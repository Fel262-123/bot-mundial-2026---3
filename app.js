const countryToIso = {
    "Argentina": "ar", "Brazil": "br", "France": "fr", "England": "gb-eng", "Spain": "es",
    "Germany": "de", "Portugal": "pt", "Netherlands": "nl", "Italy": "it", "Belgium": "be",
    "USA": "us", "Mexico": "mx", "Canada": "ca", "Japan": "jp", "South Korea": "kr",
    "Senegal": "sn", "Morocco": "ma", "Colombia": "co", "Ecuador": "ec", "Peru": "pe",
    "Chile": "cl", "Uruguay": "uy", "MEX": "mx", "GER": "de", "ARG": "ar", "ESP": "es", "FRA": "fr"
};

function getFlagUrl(countryName) {
    const iso = countryToIso[countryName] || countryToIso[countryName.toUpperCase()];
    if (iso) return `https://flagcdn.com/w80/${iso}.png`;
    return 'https://upload.wikimedia.org/wikipedia/commons/thumb/d/d3/Soccerball.svg/80px-Soccerball.svg.png';
}

// Extrae el nombre del equipo desde un ID tipo "MEX_GER_1"
function parseTeamsFromMatchId(matchId) {
    const parts = matchId.split('_');
    if(parts.length >= 2) {
        return { home: parts[0], away: parts[1] };
    }
    return { home: "Local", away: "Visita" };
}

let LIVE_PREDICTIONS = [];

document.addEventListener('DOMContentLoaded', () => {
    const matchesGrid = document.getElementById('matches-grid');
    const template = document.getElementById('match-card-template');
    
    const backendUrlInput = document.getElementById('backend-url-input');
    const fetchBtn = document.getElementById('fetch-data-btn');
    const apiStatus = document.getElementById('api-status');

    // Ocultar selector de casas de apuestas porque ahora somos nuestro propio motor
    document.querySelector('.filter-group').style.display = 'none';

    function renderMatches() {
        matchesGrid.innerHTML = ''; 

        if(LIVE_PREDICTIONS.length === 0) {
            matchesGrid.innerHTML = '<p style="grid-column: 1/-1; text-align:center; color: var(--text-secondary);">No hay datos. Haz clic en "Sincronizar Predicciones".</p>';
            return;
        }

        LIVE_PREDICTIONS.forEach(match => {
            const clone = template.content.cloneNode(true);
            const teams = parseTeamsFromMatchId(match.match_id);
            
            // Basic Info
            clone.querySelector('.match-group').textContent = `Minuto ${match.minute}'`;
            clone.querySelector('.match-time').textContent = match.last_event.toUpperCase();
            
            // Teams
            clone.querySelector('.home-team .team-name').textContent = teams.home;
            clone.querySelector('.home-team .flag').src = getFlagUrl(teams.home);
            clone.querySelector('.away-team .team-name').textContent = teams.away;
            clone.querySelector('.away-team .flag').src = getFlagUrl(teams.away);

            // Marcador en lugar de cuotas base (Reutilizamos los pills de CSS)
            clone.querySelector('.odds-header span').textContent = "Marcador Actual";
            clone.querySelector('.home-odd').textContent = match.score_home;
            clone.querySelector('.draw-odd').textContent = "-";
            clone.querySelector('.away-odd').textContent = match.score_away;

            // Probabilidades calculadas por el Backend
            clone.querySelector('.home-prob-segment').style.width = `${match.prob_home}%`;
            clone.querySelector('.draw-prob-segment').style.width = `${match.prob_draw}%`;
            clone.querySelector('.away-prob-segment').style.width = `${match.prob_away}%`;

            clone.querySelector('.home-prob-label').textContent = `${Math.round(match.prob_home)}%`;
            clone.querySelector('.draw-prob-label').textContent = `${Math.round(match.prob_draw)}%`;
            clone.querySelector('.away-prob-label').textContent = `${Math.round(match.prob_away)}%`;

            matchesGrid.appendChild(clone);
        });
    }

    async function fetchBackendData() {
        const url = backendUrlInput.value.trim();
        if (!url) {
            apiStatus.textContent = "Por favor ingresa la URL de tu Backend.";
            apiStatus.className = "status-msg error";
            return;
        }

        apiStatus.textContent = "Sincronizando con el Motor Predictivo (PostgreSQL)...";
        apiStatus.className = "status-msg";
        fetchBtn.disabled = true;

        try {
            const response = await fetch(url);
            
            if (!response.ok) {
                throw new Error("Error de conexión con el backend");
            }

            const data = await response.json();
            
            if(data.status !== 'success' || data.data.length === 0) {
                apiStatus.textContent = "No hay partidos almacenados en la base de datos.";
                apiStatus.className = "status-msg error";
                LIVE_PREDICTIONS = [];
            } else {
                LIVE_PREDICTIONS = data.data;
                apiStatus.textContent = `¡Datos sincronizados! ${LIVE_PREDICTIONS.length} partido(s) analizados.`;
                apiStatus.className = "status-msg success";
            }

            renderMatches();
            
        } catch (error) {
            console.error(error);
            apiStatus.textContent = `Error: ¿Está el backend encendido? CORS o Red: ${error.message}`;
            apiStatus.className = "status-msg error";
        } finally {
            fetchBtn.disabled = false;
        }
    }

    fetchBtn.addEventListener('click', fetchBackendData);
    renderMatches();
});
