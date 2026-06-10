// src/index.js

export default {
  // Manejador de llamadas HTTP (Frontend y Webhooks)
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // 1. Endpoint: API REST para el Frontend (app.js)
    if (request.method === 'GET' && url.pathname === '/api/predictions') {
      try {
        const { results } = await env.DB.prepare(
          "SELECT * FROM live_predictions GROUP BY match_id ORDER BY id DESC"
        ).all();
        
        return new Response(JSON.stringify({ status: 'success', data: results }), {
          headers: {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*' // Clave para evitar errores de CORS
          }
        });
      } catch (e) {
        return new Response(JSON.stringify({ error: e.message }), { status: 500, headers: {'Access-Control-Allow-Origin': '*'} });
      }
    }

    // 2. Endpoint: Telegram Webhook
    if (request.method === 'POST' && url.pathname === '/telegram-webhook') {
      try {
        const update = await request.json();
        
        if (update.message && update.message.text) {
          const text = update.message.text;
          const chatId = update.message.chat.id;

          if (text.startsWith('/start')) {
            // Guardar usuario en Cloudflare D1
            await env.DB.prepare(
              "INSERT INTO telegram_subscribers (chat_id) VALUES (?) ON CONFLICT DO NOTHING"
            ).bind(chatId).run();

            await sendTelegramMessage(env.TELEGRAM_TOKEN, chatId, "⚽ ¡Suscrito al Bot Híbrido del Mundial 2026 en Cloudflare!");
          } 
          else if (text.startsWith('/pronostico')) {
            const team = text.split(' ').slice(1).join(' ').toLowerCase();
            const { results } = await env.DB.prepare(
              "SELECT * FROM live_predictions WHERE LOWER(match_id) LIKE ? ORDER BY id DESC LIMIT 1"
            ).bind(`%${team}%`).all();

            if (results && results.length > 0) {
              const row = results[0];
              const msg = `📊 *Pronóstico Actualizado (Min ${row.minute})*\nPartido: ${row.match_id}\nMarcador: ${row.score_home} - ${row.score_away}\n\nProbabilidades:\nLocal: ${row.prob_home}% | Empate: ${row.prob_draw}% | Visita: ${row.prob_away}%`;
              await sendTelegramMessage(env.TELEGRAM_TOKEN, chatId, msg);
            } else {
              await sendTelegramMessage(env.TELEGRAM_TOKEN, chatId, `❌ No encontré un partido para: '${team}'.`);
            }
          }
        }
        return new Response('ok', { status: 200 });
      } catch (e) {
        return new Response('error', { status: 500 });
      }
    }

    return new Response('Not Found', { status: 404 });
  },

  // Manejador del CRON TRIGGER (Data Science y Notificaciones Push)
  async scheduled(event, env, ctx) {
    console.log("Cron Trigger ejecutado:", event.cron);
    
    try {
      // 1. Obtener Wisdom of the Crowd (The-Odds-API)
      const marketOdds = await fetchMarketConsensus(env.ODDS_API_KEY);
      
      // 2. Simular/Obtener Estado del Partido en Vivo
      // (En un entorno de producción, aquí se haría una petición a una API de resultados en vivo).
      const mockLiveState = { 
        match_id: "MEX_GER_1", minute: Math.floor(Math.random() * 90), 
        score_home: 1, score_away: 1, red_cards_home: 0, red_cards_away: 0 
      };
      
      // 3. Calibrar xG
      let matchMarket = marketOdds[mockLiveState.match_id] || { home_prob: 0.33, draw_prob: 0.33, away_prob: 0.33 };
      const { lambdaHome, lambdaAway } = calibrateXG(matchMarket);

      // 4. Calcular Poisson (Matemática Pura)
      const probs = recalculatePoisson(mockLiveState, lambdaHome, lambdaAway);

      // 5. Guardar en Base de Datos D1
      await env.DB.prepare(
        `INSERT INTO live_predictions (match_id, minute, score_home, score_away, prob_home, prob_draw, prob_away, event_trigger)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        mockLiveState.match_id, mockLiveState.minute, mockLiveState.score_home, mockLiveState.score_away,
        probs.home_win, probs.draw, probs.away_win, "cron_update"
      ).run();

      // 6. Notificar a Suscriptores de Telegram
      const { results: subs } = await env.DB.prepare("SELECT chat_id FROM telegram_subscribers").all();
      
      if (subs && subs.length > 0) {
        const pushText = `🚨 *ACTUALIZACIÓN MINUTO ${mockLiveState.minute}'* 🚨\nPartido: ${mockLiveState.match_id}\nMarcador: ${mockLiveState.score_home} - ${mockLiveState.score_away}\n\n📈 *Probabilidades (Híbridas)*:\nLocal: ${probs.home_win}% | Empate: ${probs.draw}% | Visita: ${probs.away_win}%`;
        
        for (const sub of subs) {
          await sendTelegramMessage(env.TELEGRAM_TOKEN, sub.chat_id, pushText);
        }
      }

    } catch (e) {
      console.error("Error en el motor Cron:", e);
    }
  }
};

// ============================================================================
// FUNCIONES DE APOYO Y DATA SCIENCE (Javascript Puro)
// ============================================================================

async function sendTelegramMessage(token, chatId, text) {
  if (!token) return;
  const url = `https://api.telegram.org/bot${token}/sendMessage`;
  await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text: text, parse_mode: 'Markdown' })
  });
}

async function fetchMarketConsensus(apiKey) {
  if (!apiKey) return {};
  const url = `https://api.the-odds-api.com/v4/sports/soccer_fifa_world_cup/odds/?apiKey=${apiKey}&regions=eu,us&markets=h2h`;
  try {
    const res = await fetch(url);
    if (!res.ok) return {};
    const data = await res.json();
    
    let consensus = {};
    for (const match of data) {
      let tHome = 0, tDraw = 0, tAway = 0, count = 0;
      for (const bm of match.bookmakers) {
        const h2h = bm.markets.find(m => m.key === 'h2h');
        if (h2h) {
          const oHome = h2h.outcomes.find(o => o.name === match.home_team)?.price;
          const oAway = h2h.outcomes.find(o => o.name === match.away_team)?.price;
          const oDraw = h2h.outcomes.find(o => o.name === 'Draw')?.price;
          
          if (oHome && oAway && oDraw) {
            const p_h = 1/oHome, p_d = 1/oDraw, p_a = 1/oAway;
            const overround = p_h + p_d + p_a;
            tHome += p_h / overround; tDraw += p_d / overround; tAway += p_a / overround;
            count++;
          }
        }
      }
      if (count > 0) {
        consensus[match.id] = { home_prob: tHome/count, draw_prob: tDraw/count, away_prob: tAway/count };
      }
    }
    return consensus;
  } catch(e) { return {}; }
}

function calibrateXG(marketProbs) {
  const { home_prob, away_prob } = marketProbs;
  const expectedGoals = 2.5;
  const sum = home_prob + away_prob;
  return {
    lambdaHome: expectedGoals * (home_prob / sum),
    lambdaAway: expectedGoals * (away_prob / sum)
  };
}

function poisson(lambda, x) {
  let p = Math.exp(-lambda) * Math.pow(lambda, x);
  let fact = 1;
  for (let i = 1; i <= x; i++) fact *= i;
  return p / fact;
}

function recalculatePoisson(state, baseLh, baseLa) {
  const timeRemaining = Math.max(0, (90 - state.minute) / 90.0);
  const modHome = (1 - (0.30 * state.red_cards_home)) * (1 + (0.20 * state.red_cards_away));
  const modAway = (1 - (0.30 * state.red_cards_away)) * (1 + (0.20 * state.red_cards_home));

  const lRemHome = baseLh * timeRemaining * modHome;
  const lRemAway = baseLa * timeRemaining * modAway;

  let pHome = 0, pDraw = 0, pAway = 0;
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < 6; j++) {
      const prob = poisson(lRemHome, i) * poisson(lRemAway, j);
      const fh = state.score_home + i;
      const fa = state.score_away + j;
      if (fh > fa) pHome += prob;
      else if (fh === fa) pDraw += prob;
      else pAway += prob;
    }
  }
  const total = pHome + pDraw + pAway || 1;
  return {
    home_win: Math.round((pHome / total) * 100),
    draw: Math.round((pDraw / total) * 100),
    away_win: Math.round((pAway / total) * 100)
  };
}
