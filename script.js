document.addEventListener('DOMContentLoaded', function() {
  let lastStation = null, fullDataset = null, allStations = [], currentRange = { start: 1991, end: 2020 };
  let dailyReferenceValues = { tmin: [], tmax: [] };
  let threshUserEdited = false;
  let dateThreshUserEdited = false;
  const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

  // Every chart render goes through this so the exact traces/layout/config used are cached —
  // lets the fullscreen toggle redraw a chart instantly from cache instead of recomputing
  // everything from the raw dataset just to resize it.
  const chartRenderCache = {};
  function renderPlot(id, traces, layout, config) {
      // Long titles get cut off on phones at the default size
      if (window.innerWidth < 600 && layout.title && typeof layout.title === 'object') {
          layout.title = { ...layout.title, font: { size: 10.5 } };
      }
      chartRenderCache[id] = { traces, layout, config };
      return Plotly.react(id, traces, layout, config);
  }

  // Plotly can't resize a chart that is hidden under the other tab, so skip those
  function resizeChart(id) {
      const el = document.getElementById(id);
      if (el && el.offsetWidth > 0 && el.data) Plotly.Plots.resize(el);
  }

  function showSpinner(msg) {
    const el = document.getElementById('pageSpinner');
    el.querySelector('.page-spinner-msg').textContent = msg || 'Loading…';
    el.style.display = 'flex';
  }
  function hideSpinner() {
    document.getElementById('pageSpinner').style.display = 'none';
  }
  // Shows the spinner, then defers the (synchronous, sometimes slow) reprocess by one tick so the
  // browser actually gets to paint the spinner first instead of freezing straight into the work.
  function triggerProcessAndPlot(msg) {
    showSpinner(msg || 'Updating...');
    setTimeout(() => { processAndPlot(); }, 16);
  }

  // CHART FULLSCREEN TOGGLE — each chart frame can expand to fill the screen and back.
  // Sizing is controlled entirely by our own `.fs-active` CSS class (always), so it doesn't depend
  // on the native `:fullscreen` pseudo-class matching correctly. The native Fullscreen API is used
  // in addition, purely to hide the browser chrome — if it's unsupported or rejected, the class-based
  // expand still works on its own (this is also the path iPhone Safari uses, since it doesn't support
  // fullscreen on non-video elements).
  const ALL_CHART_IDS = ['boxDiv', 'lineDiv', 'windowTempDiv', 'windowPrecipDiv', 'climatoDiv', 'dailyClimatoDiv'];
  let activeFrame = null;

  function requestFs(el) {
      const fn = el.requestFullscreen || el.webkitRequestFullscreen || el.msRequestFullscreen;
      if (!fn) return;
      try {
          const result = fn.call(el);
          if (result && typeof result.catch === 'function') result.catch(() => {});
      } catch (err) { /* ignore — class-based expand already handles the visual result */ }
  }
  function exitFs() {
      const fn = document.exitFullscreen || document.webkitExitFullscreen || document.msExitFullscreen;
      if (fn) { try { fn.call(document); } catch (err) { /* ignore */ } }
  }
  function currentFsElement() {
      return document.fullscreenElement || document.webkitFullscreenElement || document.msFullscreenElement || null;
  }

  function updateFsButtonIcons() {
      document.querySelectorAll('.chart-frame').forEach(frame => {
          const btn = frame.querySelector('.chart-fs-btn');
          if (!btn) return;
          const isActive = frame === activeFrame;
          btn.innerHTML = isActive ? '✕' : '⤢';
          btn.title = isActive ? 'Exit Full Screen' : 'Full Screen';
      });
  }

  function rerenderChartsForNewSize() {
      // Redraw every chart from its cached traces/layout — instant, since it skips all the
      // dataset filtering and stat recomputation that processAndPlot() would otherwise redo.
      // Plotly.react measures the container fresh each call, so this still fixes the sizing.
      requestAnimationFrame(() => requestAnimationFrame(() => {
          ALL_CHART_IDS.forEach(id => {
              const cached = chartRenderCache[id];
              if (!cached || !document.getElementById(id) || !document.getElementById(id).offsetWidth) return;
              try {
                  Plotly.react(id, cached.traces, cached.layout, cached.config);
                  resizeChart(id);
              } catch (err) { /* chart not yet drawn */ }
          });
      }));
  }

  function expandFrame(frame) {
      if (activeFrame && activeFrame !== frame) collapseFrame(activeFrame);
      frame.classList.add('fs-active');
      document.body.classList.add('fs-active-lock');
      activeFrame = frame;
      updateFsButtonIcons();
      requestFs(frame); // cosmetic: hides browser chrome when supported; safe no-op otherwise
      rerenderChartsForNewSize();
  }
  function collapseFrame(frame) {
      frame.classList.remove('fs-active');
      document.body.classList.remove('fs-active-lock');
      if (activeFrame === frame) activeFrame = null;
      updateFsButtonIcons();
      if (currentFsElement() === frame) exitFs();
      rerenderChartsForNewSize();
  }
  function toggleChartFrame(frame) {
      if (activeFrame === frame) collapseFrame(frame);
      else expandFrame(frame);
  }

  document.querySelectorAll('.chart-fs-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const frame = document.getElementById(btn.dataset.frame);
          if (!frame) return;
          toggleChartFrame(frame);
      });
  });

  document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && activeFrame) collapseFrame(activeFrame);
  });

  // If the user exits native fullscreen some other way (Escape, browser UI, swipe on mobile),
  // keep our class in sync so the chart collapses back down too.
  ['fullscreenchange', 'webkitfullscreenchange', 'msfullscreenchange'].forEach(evt => {
      document.addEventListener(evt, () => {
          if (!currentFsElement() && activeFrame) collapseFrame(activeFrame);
      });
  });

  // ResizeObserver is the correct, timing-proof way to know when a chart's container has actually
  // finished laying out at a new size (unlike a guessed setTimeout delay) — fire Plotly's resize
  // exactly when that happens, whether triggered by our fullscreen toggle or anything else
  // (window resize, orientation change, sidebar toggling, etc).
  if (window.ResizeObserver) {
      ALL_CHART_IDS.forEach(id => {
          const el = document.getElementById(id);
          if (!el) return;
          let debounce = null;
          const ro = new ResizeObserver(() => {
              clearTimeout(debounce);
              debounce = setTimeout(() => {
                  if (window.Plotly) {
                      try { resizeChart(id); } catch (err) { /* chart not yet drawn */ }
                  }
              }, 40);
          });
          ro.observe(el);
      });
  }

  function dayOfYear(dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    return Math.round((new Date(y, m-1, d) - new Date(y, 0, 1)) / 86400000) + 1;
  }
  function doyToDateStr(doy) {
    return new Date(2023, 0, doy).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
  }
  // Groups every day with a TMIN reading by year (done once, then reused for each threshold/season)
  function groupTminByYear() {
    const byYear = {};
    (fullDataset || []).forEach(d => {
      if (d.TMIN == null || !d.DATE) return;
      const y = d.DATE.slice(0, 4);
      (byYear[y] || (byYear[y] = [])).push(d);
    });
    return byYear;
  }
  // Record earliest/latest "last spring" or "first fall" date at/below a threshold, across ALL years
  // (not just the selected normals period). Uses the same year-coverage rule as the average cards
  // (>= 200 days of TMIN) so sparse years can't create bogus records. Returns every year that tied.
  function frostRecordDates(byYear, thresholdF, season) {
    const threshold = Math.round((thresholdF - 32) * 5 / 9 * 10);
    const events = []; // one { year, md } per year that had a qualifying frost in the season
    let yearsWithData = 0;
    Object.keys(byYear).forEach(y => {
      const rows = byYear[y];
      if (rows.length < 200) return;
      yearsWithData++;
      const hits = rows.filter(d => d.TMIN <= threshold);
      const inSeason = season === 'spring'
        ? hits.filter(d => parseInt(d.DATE.split('-')[1]) <= 6)
        : hits.filter(d => parseInt(d.DATE.split('-')[1]) >= 7);
      if (!inSeason.length) return;
      // ISO dates sort chronologically: last spring hit = max, first fall hit = min
      const pick = inSeason.reduce((best, d) => {
        if (best === null) return d.DATE;
        return season === 'spring' ? (d.DATE > best ? d.DATE : best) : (d.DATE < best ? d.DATE : best);
      }, null);
      events.push({ year: parseInt(y), md: pick.slice(5) });
    });
    if (!events.length) return yearsWithData >= 10 ? 'none' : null;
    const mds = events.map(e => e.md).sort(); // MM-DD strings sort chronologically
    const earlyMd = mds[0], lateMd = mds[mds.length - 1];
    const yearsFor = (md) => events.filter(e => e.md === md).map(e => ({ year: e.year }));
    return { early: { md: earlyMd, rows: yearsFor(earlyMd) }, late: { md: lateMd, rows: yearsFor(lateMd) } };
  }

  function medianFrostDate(thresholdF, season, rangeS, rangeE) {
    if (!fullDataset) return null;
    const threshold = Math.round((thresholdF - 32) * 5 / 9 * 10);
    const years = [...new Set(fullDataset.map(d => parseInt(d.DATE.split('-')[0])))]
        .filter(y => y >= rangeS && y <= rangeE)
        .sort();
    const qualifying = [];
    let yearsWithData = 0;
    years.forEach(y => {
      const rows = fullDataset.filter(d => parseInt(d.DATE.split('-')[0]) === y && d.TMIN != null);
      if (rows.length < 200) return;
      yearsWithData++;
      const hits = rows.filter(d => d.TMIN <= threshold);
      if (season === 'spring') {
        const springHits = hits.filter(d => parseInt(d.DATE.split('-')[1]) <= 6);
        if (springHits.length) qualifying.push(Math.max(...springHits.map(d => dayOfYear(d.DATE))));
      } else {
        const fallHits = hits.filter(d => parseInt(d.DATE.split('-')[1]) >= 7);
        if (fallHits.length) qualifying.push(Math.min(...fallHits.map(d => dayOfYear(d.DATE))));
      }
    });
    if (qualifying.length === 0) return yearsWithData >= 10 ? 'none' : null;
    if (qualifying.length < 5) return null;
    const sorted = [...qualifying].sort((a, b) => a - b);
    return doyToDateStr(sorted[Math.floor(sorted.length / 2)]);
  }

  const map = L.map('map', { zoomSnap: 0.5 }).setView([35.5, -80], 7);
  L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png?key=cb1_2bv5_1_b89ed0565454b10cc432d585', { attribution: '&copy; CARTO' }).addTo(map);
  const markers = L.markerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 40 });

  const legend = L.control({ position: 'bottomright' });
  
  legend.onAdd = function (map) {
      const div = L.DomUtil.create('div', 'legend');
      
      // Using a template string to keep it clean
      div.innerHTML = `
          <strong style="display:block; margin-bottom:5px; font-size:0.75rem;">Station Type</strong>
          <div><i style="background: #10ac84;"></i>COOP (USC)</div>
          <div><i style="background: #f39c12;"></i>RAWS (USR)</div>
          <div><i style="background: #2e86de;"></i>ASOS/AWOS (USW)</div>
      `;
      return div;
  };

legend.addTo(map);

  // Define a custom Leaflet Control
  const LocateControl = L.Control.extend({
      options: { position: 'topleft' },
      onAdd: function(map) {
          // Create the main container with Leaflet's 'leaflet-bar' class
          const container = L.DomUtil.create('div', 'leaflet-bar leaflet-control leaflet-control-locate');

          // Create a link element to match the structure of Zoom buttons
          const link = L.DomUtil.create('a', '', container);
          link.href = '#';
          link.title = "Find nearest station";
          link.role = "button";
          link.ariaLabel = "Find nearest station";

          link.innerHTML = `
              <svg viewBox="0 0 16 16" fill="currentColor">
                  <path d="M8 16s6-5.686 6-10A6 6 0 0 0 2 6c0 4.314 6 10 6 10zm0-7a3 3 0 1 1 0-6 3 3 0 0 1 0 6z"/>
              </svg>`;

          // Move the click event to the link
          link.onclick = function(e) {
              e.preventDefault();
              e.stopPropagation();

              if (!navigator.geolocation) {
                  alert("Geolocation is not supported");
                  return;
              }

              // Your existing geolocation logic here...
              navigator.geolocation.getCurrentPosition((position) => {
                  const userLat = position.coords.latitude;
                  const userLon = position.coords.longitude;
                  if (allStations.length === 0) return;
                  let closest = null;
                  let minDist = Infinity;
                  allStations.forEach(st => {
                      if (!st.lat || !st.lon) return;
                      const d = Math.sqrt(Math.pow(userLat - st.lat, 2) + Math.pow(userLon - st.lon, 2));
                      if (d < minDist) {
                          minDist = d;
                          closest = st;
                      }
                  });
                  if (closest) {
                      map.flyTo([userLat, userLon], 10);
                      setTimeout(() => selectStation(closest), 1000);
                  }
              }, () => alert("Location access denied"));
          };

          return container;
      }
  });

  map.addControl(new LocateControl());

  function getStationStyles(id) {
    if (id.startsWith('USC')) return { fill: 'rgba(16, 172, 132, 0.3)', stroke: '#10ac84' };
    if (id.startsWith('USR')) return { fill: 'rgba(243, 156, 18, 0.3)', stroke: '#f39c12' };
    if (id.startsWith('USW')) return { fill: 'rgba(46, 134, 222, 0.3)', stroke: '#2e86de' };
    return { fill: 'rgba(149, 165, 166, 0.3)', stroke: '#95a5a6' };
  }

  Papa.parse('data/stations.csv', {
    download: true, header: true, skipEmptyLines: true,
    complete: function(results) {
      allStations = results.data;
      allStations.forEach(st => {
        if(!st.lat || !st.lon) return;
        const styles = getStationStyles(st.station);
        const dot = L.circleMarker([parseFloat(st.lat), parseFloat(st.lon)], {
          radius: 6, fillColor: styles.fill, color: styles.stroke, weight: 2, opacity: 1, fillOpacity: 1
        });
        dot.bindTooltip(`${st.name}, ${st.state || ''}`);
        dot.on('click', () => selectStation(st));
        markers.addLayer(dot);
      });
      map.addLayer(markers);
      const mapSpinner = document.getElementById('mapSpinner');
      if (mapSpinner) mapSpinner.style.display = 'none';
    },
    error: function() {
      // Still dismiss the spinner on failure so it doesn't spin forever; the map itself
      // (tiles, zoom controls) remains usable even without station markers.
      const mapSpinner = document.getElementById('mapSpinner');
      if (mapSpinner) mapSpinner.style.display = 'none';
    }
  });

  const searchInput = document.getElementById('stationSearch');
  searchInput.value = '';
  const searchResults = document.getElementById('searchResults');
  const clearBtn = document.getElementById('clearSearch');

  searchInput.addEventListener('input', (e) => {
    const val = e.target.value.toLowerCase();
    clearBtn.style.display = val.length > 0 ? 'block' : 'none';
    searchResults.innerHTML = '';
    if (val.length < 2) { searchResults.style.display = 'none'; return; }
    const filtered = allStations.filter(s => s.name.toLowerCase().includes(val) || s.station.toLowerCase().includes(val)).slice(0, 15);
    if (filtered.length > 0) {
        filtered.forEach(s => {
                const div = document.createElement('div');
                div.className = 'search-item';

                // This line adds the name, the ID below it, and the State Badge on the right
                div.innerHTML = `
                    <div style="display: flex; justify-content: space-between; align-items: center; width: 100%;">
                        <div>
                            <strong>${s.name}</strong><br>
                            <small style="color:var(--sub-text)">${s.station}</small>
                        </div>
                        <span class="state-badge">${s.state || ''}</span>
                    </div>
                `;
                  
                div.onclick = () => { 
                    selectStation(s); 
                    searchResults.style.display = 'none'; 
                    searchInput.value = ''; 
                    clearBtn.style.display = 'none'; 
                };
                searchResults.appendChild(div);
            });
        searchResults.style.display = 'block';
    } else { searchResults.style.display = 'none'; }
  });

  clearBtn.onclick = () => { searchInput.value = ''; clearBtn.style.display = 'none'; searchResults.style.display = 'none'; searchInput.focus(); };

  document.addEventListener('click', (e) => {
    // We check if the click was anywhere OTHER than the input or the results box
    const isClickInsideSearch = searchInput.contains(e.target) || searchResults.contains(e.target);

    if (!isClickInsideSearch) {
        searchResults.style.display = 'none';
    }
  });

  function selectStation(st) {
    lastStation = st;
    map.setView([st.lat, st.lon], 11);
    triggerDataFetch();
  }

  function triggerDataFetch() {
      if (!lastStation) return;
      const statePath = (lastStation.state || 'UNK').toUpperCase();
      const filePath = `data/daily/${statePath}/${lastStation.station}.csv`;
      showSpinner('Loading station data...');

      Papa.parse(filePath, {
        download: true, 
        header: true, 
        dynamicTyping: true, 
        skipEmptyLines: true,
        complete: function(results) {
          fullDataset = results.data;

          // Filter out any rows without a valid date to calculate year range
          const validRows = fullDataset.filter(d => d.DATE);
          const years = validRows.map(d => parseInt(d.DATE.split('-')[0]));

          const minYear = Math.min(...years);
          const maxYear = Math.max(...years);

          // Update the header with the Name, Station ID Badge, and Date Range
          document.getElementById('stationHeader').innerHTML = `
              <span>Station:</span>
              <span style="color:var(--text)">${lastStation.name}, ${lastStation.state}</span>
              <span class="station-id-badge">${lastStation.station}</span>
              <span style="font-size:0.85rem; color:var(--sub-text); font-weight:400;">
                  (${minYear}–${maxYear})
              </span>
          `;
            
          processAndPlot();
          document.getElementById('cardTabs').style.display = 'flex';
          document.getElementById('climatoWrap').style.display = 'block';
          hideSpinner();
        },
        error: function() {
          hideSpinner();
        }
      });
    }

  function populateDays(selectedDay = null) {
    const month = parseInt(document.getElementById('month').value);
    const daySelect = document.getElementById('day');
    const daysInMonth = new Date(2024, month, 0).getDate();
    const prevVal = selectedDay || parseInt(daySelect.value) || 1;
    daySelect.innerHTML = '';
    for (let i = 1; i <= daysInMonth; i++) {
      const opt = document.createElement('option');
      opt.value = i; opt.innerHTML = i;
      if (i === prevVal || (i === daysInMonth && prevVal > daysInMonth)) opt.selected = true;
      daySelect.appendChild(opt);
    }
  }

// --- INITIALIZE YEAR DROPDOWN ---
const yearSelect = document.getElementById('yearSelect');
const currYear = new Date().getFullYear();

for (let y = currYear; y >= 1850; y--) {
    let opt = document.createElement('option');
    opt.value = y;
    opt.textContent = y;
    if (y === currYear) opt.selected = true;
    yearSelect.appendChild(opt);
}

let isSyncing = false;

function syncPeriodToYear(year) {
    let start, end;

    // 1. Handle the outliers first
    if (year < 1961) {
        start = 0; end = 9999; // All Data
    } 
    else if (year > 2020) {
        start = 1991; end = 2020; // Default to most recent normal
    }
    // 2. Handle overlaps by prioritizing the most "current" bracket for that year
    else if (year >= 1991) {
        start = 1991; end = 2020;
    } else if (year >= 1981) {
        start = 1981; end = 2010;
    } else if (year >= 1971) {
        start = 1971; end = 2000;
    } else if (year >= 1961) {
        start = 1961; end = 1990;
    }

    // Now find the button and click it
    const buttons = document.querySelectorAll('.period-btn');
    buttons.forEach(btn => {
        if (parseInt(btn.dataset.start) === start && parseInt(btn.dataset.end) === end) {
            // Check if it's already active to prevent "click loops"
            if (!btn.classList.contains('active')) {
                btn.click();
            }
        }
    });
}

document.getElementById('yearSelect').addEventListener('change', (e) => {
    if (isSyncing) return;
    isSyncing = true;
    
    const selectedYear = parseInt(e.target.value);
    syncPeriodToYear(selectedYear);
    
    triggerProcessAndPlot('Updating...');
    
    isSyncing = false;
});

  function updateToggleColors() {
    const isF = document.getElementById('unitToggle').checked;
    const labelC = document.getElementById('labelC');
    const labelF = document.getElementById('labelF');
    if (isF) { labelF.classList.add('unit-active'); labelC.classList.remove('unit-active'); }
    else { labelC.classList.add('unit-active'); labelF.classList.remove('unit-active'); }
  }

  const now = new Date();
  document.getElementById('month').value = now.getMonth() + 1;
  populateDays(now.getDate());
  document.getElementById('defaultPeriod').classList.add('active');
  updateToggleColors();

  // Change triggerDataFetch to processAndPlot so we use the data already in memory
  document.getElementById('month').addEventListener('change', () => { 
      populateDays(); 
      triggerProcessAndPlot('Updating...'); 
  });

  document.getElementById('day').addEventListener('change', () => triggerProcessAndPlot('Updating...'));

  document.getElementById('unitToggle').addEventListener('change', () => { 
      updateToggleColors(); 
      const isF = document.getElementById('unitToggle').checked;
      const threshInput = document.getElementById('threshTemp');
      const cur = parseFloat(threshInput.value);
      if (!threshUserEdited) {
          threshInput.value = isF ? 50 : 10;
      } else if (!isNaN(cur)) {
          threshInput.value = Math.round(isF ? (cur * 9/5 + 32) : ((cur - 32) * 5/9));
      }
      const dateThreshInput = document.getElementById('dateThreshTemp');
      const dCur = parseFloat(dateThreshInput.value);
      if (!dateThreshUserEdited) {
          dateThreshInput.value = isF ? 90 : 30;
      } else if (!isNaN(dCur)) {
          dateThreshInput.value = Math.round(isF ? (dCur * 9/5 + 32) : ((dCur - 32) * 5/9));
      }
      triggerProcessAndPlot('Updating...'); 
  });

  document.getElementById('dateThreshTemp').addEventListener('input', () => {
      dateThreshUserEdited = true;
      updateDateThresholdCard();
  });
  ['dateThreshWhich', 'dateThreshCompare', 'dateThreshField', 'dateThreshSeason'].forEach(id => {
      document.getElementById(id).addEventListener('change', updateDateThresholdCard);
  });

  document.getElementById('threshTemp').addEventListener('input', () => {
      threshUserEdited = true;
      updateThresholdCard();
  });
  document.getElementById('threshCompare').addEventListener('change', updateThresholdCard);
  document.getElementById('threshField').addEventListener('change', updateThresholdCard);

  document.getElementById('todayBtn').addEventListener('click', () => {
      const today = new Date();
      const currentYear = currYear;

      document.getElementById('month').value = today.getMonth() + 1;
      populateDays(today.getDate()); // Update the day dropdown options
      document.getElementById('day').value = today.getDate();
      document.getElementById('yearSelect').value = currentYear;

      syncPeriodToYear(currentYear);
      triggerProcessAndPlot('Updating...'); // Refresh everything
  });

  // Each chart frame lists the tab(s) it belongs to in data-tabs
  function showChartsForTab(tab) {
    document.querySelectorAll('.chart-frame[data-tabs]').forEach(f => {
      f.classList.toggle('tab-hidden', !f.dataset.tabs.split(' ').includes(tab));
    });
  }
  showChartsForTab('tempTab');

  document.querySelectorAll('.card-tab').forEach(btn => {
    btn.addEventListener('click', function() {
      document.querySelectorAll('.card-tab').forEach(b => b.classList.remove('active'));
      this.classList.add('active');
      document.querySelectorAll('.tab-content').forEach(t => t.style.display = 'none');
      document.getElementById(this.dataset.tab).style.display = 'block';
      showChartsForTab(this.dataset.tab);
      rerenderChartsForNewSize();
    });
  });

  document.querySelectorAll('.period-btn').forEach(btn => {
    btn.addEventListener('click', function() {
      document.querySelectorAll('.period-btn').forEach(b => b.classList.remove('active'));
      this.classList.add('active');
      currentRange.start = parseInt(this.dataset.start);
      currentRange.end = parseInt(this.dataset.end);
      triggerProcessAndPlot('Recalculating normals...');
    });
  });

  async function fetchLiveComparison(lat, lon, normalHighVal, normalLowVal) {
      const liveRow = document.getElementById('liveRow');
      const isF = document.getElementById('unitToggle').checked;
      const unit = isF ? "°F" : "°C";

      try {
          const pointRes = await fetch(`https://api.weather.gov/points/${lat},${lon}`);
          const pointData = await pointRes.json();
          const hourlyUrl = pointData.properties.forecastHourly;
          
          const stationListRes = await fetch(pointData.properties.observationStations);
          const stationListData = await stationListRes.json();
          const stationFeature = stationListData.features[0];
          const stationId = stationFeature.properties.stationIdentifier;
          const stationName = stationFeature.properties.name;

          const [hourlyRes, obsRes] = await Promise.all([
              fetch(hourlyUrl),
              fetch(`https://api.weather.gov/stations/${stationId}/observations`)
          ]);

          const hourlyData = await hourlyRes.json();
          const obsData = await obsRes.json();
          const todayStr = new Date().toDateString();

          const todayObsF = obsData.features
              .filter(obs => new Date(obs.properties.timestamp).toDateString() === todayStr)
              .map(obs => obs.properties.temperature.value)
              .filter(v => v !== null)
              .map(v => (v * 9/5 + 32));

          const actualLowF = todayObsF.length ? Math.min(...todayObsF) : null;
          const actualHighF = todayObsF.length ? Math.max(...todayObsF) : null;

          const currentTime = new Date();
          const forecastRemainingF = hourlyData.properties.periods
              .filter(p => new Date(p.startTime).toDateString() === todayStr)
              .filter(p => new Date(p.startTime) >= currentTime)
              .map(p => p.temperature);

          const forecastLowF = forecastRemainingF.length ? Math.min(...forecastRemainingF) : null;
          const forecastHighF = forecastRemainingF.length ? Math.max(...forecastRemainingF) : null;

          let finalLowF = actualLowF;
          if (forecastLowF !== null) finalLowF = (finalLowF === null) ? forecastLowF : Math.min(finalLowF, forecastLowF);

          let finalHighF = actualHighF;
          if (forecastHighF !== null) finalHighF = (finalHighF === null) ? forecastHighF : Math.max(finalHighF, forecastHighF);

          const dispHigh = isF ? finalHighF : (finalHighF - 32) * 5/9;
          const dispLow = isF ? finalLowF : (finalLowF - 32) * 5/9;

          liveRow.style.display = 'flex';
          document.getElementById('liveMin').textContent = dispLow.toFixed(1) + unit;
          document.getElementById('liveMax').textContent = dispHigh.toFixed(1) + unit;

          const sourceTag = `<br><span style="font-size:0.6rem; color:var(--sub-text); font-weight:400; text-transform:none;">Source: ${stationName}</span>`;
          
          const isMinObserved = actualLowF !== null && (forecastLowF === null || actualLowF <= forecastLowF);
          const isMaxObserved = actualHighF !== null && (forecastHighF === null || actualHighF >= forecastHighF);

          document.getElementById('liveMinLabel').innerHTML = (isMinObserved ? "Observed Minimum Temperature" : "Projected Minimum Temperature") + sourceTag;
          document.getElementById('liveMaxLabel').innerHTML = (isMaxObserved ? "Observed Maximum Temperature" : "Projected Maximum Temperature") + sourceTag;

          updateDepartureBadge('liveMinDep', dispLow, normalLowVal, dailyReferenceValues.tmin);
          updateDepartureBadge('liveMaxDep', dispHigh, normalHighVal, dailyReferenceValues.tmax);

      } catch (e) {
          console.error("Live fetch failed", e);
          liveRow.style.display = 'none';
      }
  }

  function updateDepartureBadge(id, current, normal, referenceValues, label = 'daily average') {
      const el = document.getElementById(id);
      if (normal === "--" || !referenceValues || referenceValues.length === 0) { el.textContent = ""; return; }
      
      const cleanNormal = parseFloat(normal.toString().replace(/[^\d.-]/g, ''));
      const diffNum = parseFloat(current) - cleanNormal;
      const diffStr = diffNum.toFixed(1);
      
      if (isNaN(diffNum)) { el.textContent = ""; return; }

      const avg = referenceValues.reduce((a, b) => a + b, 0) / referenceValues.length;
      const stdDev = Math.sqrt(referenceValues.reduce((s, v) => s + Math.pow(v - avg, 2), 0) / referenceValues.length);
      const sigma = stdDev > 0 ? Math.abs(diffNum) / stdDev : 0;

      let classification = "Normal";
      if (sigma > 2) classification = (diffNum > 0 ? "Well Above" : "Well Below") + " Normal";
      else if (sigma > 1) classification = (diffNum > 0 ? "Above" : "Below") + " Normal";

      const fullText = `${diffNum > 0 ? '+' : ''}${diffStr}° from ${label} (${classification})`;

      if (diffNum > 0.05) {
          el.style.color = "var(--max-color)";
          el.textContent = fullText;
      } else if (diffNum < -0.05) {
          el.style.color = "var(--min-color)";
          el.textContent = fullText;
      } else {
          el.style.color = "var(--sub-text)";
          el.textContent = `Exactly at ${label} (Normal)`;
      }
  }

  function getSigmaClassification(current, normal, referenceValues) {
    if (normal === "--" || !referenceValues || referenceValues.length === 0) return "";
    
    const cleanNormal = parseFloat(normal.toString().replace(/[^\d.-]/g, ''));
    const diffNum = parseFloat(current) - cleanNormal;
    if (isNaN(diffNum)) return "";

    const avg = referenceValues.reduce((a, b) => a + b, 0) / referenceValues.length;
    const stdDev = Math.sqrt(referenceValues.reduce((s, v) => s + Math.pow(v - avg, 2), 0) / referenceValues.length);
    const sigma = stdDev > 0 ? Math.abs(diffNum) / stdDev : 0;

    if (Math.abs(diffNum) <= 0.05) return "Normal"; // Match your "Exactly at" logic
    if (sigma > 2) return (diffNum > 0 ? "Well Above" : "Well Below") + " Normal";
    if (sigma > 1) return (diffNum > 0 ? "Above" : "Below") + " Normal";
    return "Normal";
}

  function processAndPlot() {
    if (!fullDataset) return;

    // 1. SET UP VARIABLES
    const mIdx = parseInt(document.getElementById('month').value);
    const dReq = parseInt(document.getElementById('day').value);
    const sYear = parseInt(document.getElementById('yearSelect').value);
    const isF = document.getElementById('unitToggle').checked;
    const unit = isF ? "°F" : "°C";
    const convert = (v) => (v == null ? null : (isF ? (v * 9/5 + 32) : v));
    const monthName = monthNames[mIdx - 1];
    const systemYear = currYear;
    const todayDate = new Date();
    const currentSystemMonth = todayDate.getMonth() + 1;
    const isCurrentPartialMonth = (sYear === systemYear && mIdx === currentSystemMonth);

    const fmtDate = (dateStr) => {
        const [y, m, d] = dateStr.split('-').map(Number);
        return `${monthNames[m-1]} ${d}, ${y}`;
    };

    // Finds the latest DATE (YYYY-MM-DD strings sort correctly) among rows that have `field`
    // populated; falls back to the latest date of any row if none have that field.
    const latestDateInScope = (rows, field) => {
        const withField = rows.filter(d => d[field] != null);
        const use = withField.length ? withField : rows.filter(d => d.DATE);
        if (!use.length) return null;
        return use.reduce((latest, d) => (!latest || d.DATE > latest) ? d.DATE : latest, null);
    };

    const getStdDev = (values) => {
        if (!values || values.length === 0) return 0;
        const avg = values.reduce((a, b) => a + b, 0) / values.length;
        return Math.sqrt(values.reduce((s, v) => s + Math.pow(v - avg, 2), 0) / values.length);
    };

    // 2. UPDATE LABELS & RANGE TEXT
    let startYear = parseInt(currentRange.start);
    let endYear = parseInt(currentRange.end);

    if (startYear === 0 || endYear >= 9999) {
        const yearList = fullDataset.map(d => parseInt(d.DATE.split('-')[0])).filter(y => !isNaN(y));
        startYear = Math.min(...yearList);
        endYear = Math.max(...yearList);
    }

    const rangeText = `${startYear}–${endYear}`;
    const rangeHtml = `<br><span style="font-size:0.65rem; color:var(--sub-text); font-weight:400; text-transform:none;">${rangeText}</span>`;

    document.getElementById('dayMinLabel').innerHTML = `${monthName} ${dReq} Average Minimum Temperature ${rangeHtml}`;
    document.getElementById('dayMaxLabel').innerHTML = `${monthName} ${dReq} Average Maximum Temperature ${rangeHtml}`;
    document.getElementById('monMinLabel').innerHTML = `${monthName} Average Minimum Temperature ${rangeHtml}`;
    document.getElementById('monMaxLabel').innerHTML = `${monthName} Average Maximum Temperature ${rangeHtml}`;
    document.getElementById('coldestMinDayLabel').innerHTML = `Day of Average Coldest Minimum Temperature ${rangeHtml}`;
    document.getElementById('coldestMaxDayLabel').innerHTML = `Day of Average Coldest Maximum Temperature ${rangeHtml}`;
    document.getElementById('warmestMinDayLabel').innerHTML = `Day of Average Warmest Minimum Temperature ${rangeHtml}`;
    document.getElementById('warmestMaxDayLabel').innerHTML = `Day of Average Warmest Maximum Temperature ${rangeHtml}`;
    document.getElementById('driestMonthLabel').innerHTML = `Driest Month (Average) ${rangeHtml}`;
    document.getElementById('wettestMonthLabel').innerHTML = `Wettest Month (Average) ${rangeHtml}`;


    // 3. PROCESS DATA FOR CARDS AND BOX PLOTS
    const rawMonthData = fullDataset.filter(d => d.DATE && parseInt(d.DATE.split('-')[1]) === mIdx)
      .map(r => ({
        year: parseInt(r.DATE.split('-')[0]),
        day: parseInt(r.DATE.split('-')[2]),
        tmax: (r.TMAX != null) ? r.TMAX/10 : null,
        tmin: (r.TMIN != null) ? r.TMIN/10 : null
      }));

    const periodData = rawMonthData.filter(d => d.year >= currentRange.start && d.year <= currentRange.end);
    const dailyRows = periodData.filter(d => d.day === dReq);
    const getAvg = (arr) => arr.length ? (arr.reduce((a,b)=>a+b,0)/arr.length).toFixed(1) : "--";
    
    dailyReferenceValues.tmin = dailyRows.map(r => convert(r.tmin)).filter(v => v !== null);
    dailyReferenceValues.tmax = dailyRows.map(r => convert(r.tmax)).filter(v => v !== null);

    const finalAvgMax = getAvg(dailyReferenceValues.tmax);
    const finalAvgMin = getAvg(dailyReferenceValues.tmin);

    document.getElementById('avgMax').textContent = finalAvgMax + unit;
    document.getElementById('avgMin').textContent = finalAvgMin + unit;
    document.getElementById('monMax').textContent = getAvg(periodData.map(r => convert(r.tmax)).filter(v => v !== null)) + unit;
    document.getElementById('monMin').textContent = getAvg(periodData.map(r => convert(r.tmin)).filter(v => v !== null)) + unit;

    // CLIMATOLOGICAL COLDEST/WARMEST DAY OF YEAR — average tmin/tmax per calendar day (MM-DD),
    // across all years in the selected normals period, over the whole year (not just the selected month)
    const dailyClimo = {};
    fullDataset.forEach(d => {
        if (!d.DATE) return;
        const p = d.DATE.split('-');
        const y = parseInt(p[0]);
        if (y < startYear || y > endYear) return;
        const md = `${p[1]}-${p[2]}`;
        if (!dailyClimo[md]) dailyClimo[md] = { tmaxSum: 0, tmaxN: 0, tminSum: 0, tminN: 0 };
        if (d.TMAX != null) { dailyClimo[md].tmaxSum += d.TMAX / 10; dailyClimo[md].tmaxN++; }
        if (d.TMIN != null) { dailyClimo[md].tminSum += d.TMIN / 10; dailyClimo[md].tminN++; }
    });

    let coldestMinDay = null, coldestMaxDay = null, warmestMinDay = null, warmestMaxDay = null;
    Object.keys(dailyClimo).forEach(md => {
        const rec = dailyClimo[md];
        if (rec.tminN > 0) {
            const avg = rec.tminSum / rec.tminN;
            if (!coldestMinDay || avg < coldestMinDay.avg) coldestMinDay = { md, avg };
            if (!warmestMinDay || avg > warmestMinDay.avg) warmestMinDay = { md, avg };
        }
        if (rec.tmaxN > 0) {
            const avg = rec.tmaxSum / rec.tmaxN;
            if (!coldestMaxDay || avg < coldestMaxDay.avg) coldestMaxDay = { md, avg };
            if (!warmestMaxDay || avg > warmestMaxDay.avg) warmestMaxDay = { md, avg };
        }
    });

    const fmtMonthDay = (md) => {
        const [mm, dd] = md.split('-').map(Number);
        return `${monthNames[mm - 1]} ${dd}`;
    };
    const fmtClimoDay = (rec) => rec ? `${fmtMonthDay(rec.md)} (${convert(rec.avg).toFixed(1)}${unit})` : '--';

    document.getElementById('coldestMinDay').textContent = fmtClimoDay(coldestMinDay);
    document.getElementById('coldestMaxDay').textContent = fmtClimoDay(coldestMaxDay);
    document.getElementById('warmestMinDay').textContent = fmtClimoDay(warmestMinDay);
    document.getElementById('warmestMaxDay').textContent = fmtClimoDay(warmestMaxDay);

    // RECORD HIGH/LOW — uses ALL data (rawMonthData has no year filter)
    const allDayRows = rawMonthData.filter(d => d.day === dReq);

    const yearSmall = (text) => `<br><span style="font-size:0.65rem; color:var(--sub-text); font-weight:400; text-transform:none;">${text}</span>`;

    // Finds the record (max or min) value of `field` across `rows`, then returns EVERY row that
    // ties that value — not just the first one encountered — so "Set in ____" can list every
    // tied year instead of only the first.
    const findRecordRows = (rows, field, mode) => {
        let best = null;
        rows.forEach(r => {
            const v = r[field];
            if (v === null || v === undefined) return;
            if (best === null || (mode === 'max' ? v > best : v < best)) best = v;
        });
        if (best === null) return { value: null, rows: [] };
        return { value: best, rows: rows.filter(r => r[field] === best) };
    };
    // Formats tied record rows as "Set in 2005, 1998" — or, with detailFn, "Set in 2005 (Jul 15), 1998 (Jul 20)"
    const tieText = (tied, detailFn) => {
        if (!tied.length) return '';
        const parts = detailFn
            ? [...new Set(tied.map(r => `${r.year} ${detailFn(r)}`))]
            : [...new Set(tied.map(r => r.year))];
        return parts.sort().join(', ');
    };

    const recDayMax = findRecordRows(allDayRows, 'tmax', 'max');
    const recDayMin = findRecordRows(allDayRows, 'tmin', 'min');
    const recMonMax = findRecordRows(rawMonthData, 'tmax', 'max');
    const recMonMin = findRecordRows(rawMonthData, 'tmin', 'min');

    document.getElementById('recDayMinLabel').innerHTML = `${monthName} ${dReq} Record Minimum Temperature${recDayMin.rows.length ? yearSmall(`Set in ${tieText(recDayMin.rows)}`) : ''}`;
    document.getElementById('recDayMaxLabel').innerHTML = `${monthName} ${dReq} Record Maximum Temperature${recDayMax.rows.length ? yearSmall(`Set in ${tieText(recDayMax.rows)}`) : ''}`;
    document.getElementById('recDayMin').textContent = recDayMin.value !== null ? convert(recDayMin.value).toFixed(1) + unit : "--";
    document.getElementById('recDayMax').textContent = recDayMax.value !== null ? convert(recDayMax.value).toFixed(1) + unit : "--";

    document.getElementById('recMonMinLabel').innerHTML = `${monthName} Record Minimum Temperature${recMonMin.rows.length ? yearSmall(`Set in ${tieText(recMonMin.rows, r => `(${monthName} ${r.day})`)}`) : ''}`;
    document.getElementById('recMonMaxLabel').innerHTML = `${monthName} Record Maximum Temperature${recMonMax.rows.length ? yearSmall(`Set in ${tieText(recMonMax.rows, r => `(${monthName} ${r.day})`)}`) : ''}`;
    document.getElementById('recMonMin').textContent = recMonMin.value !== null ? convert(recMonMin.value).toFixed(1) + unit : "--";
    document.getElementById('recMonMax').textContent = recMonMax.value !== null ? convert(recMonMax.value).toFixed(1) + unit : "--";

    // RECORD WARMEST LOW / COOLEST HIGH — all data, no period filter
    const recDayMaxMin = findRecordRows(allDayRows, 'tmin', 'max');
    const recDayMinMax = findRecordRows(allDayRows, 'tmax', 'min');
    const recMonMaxMin = findRecordRows(rawMonthData, 'tmin', 'max');
    const recMonMinMax = findRecordRows(rawMonthData, 'tmax', 'min');

    document.getElementById('recDayMaxMinLabel').innerHTML = `${monthName} ${dReq} Record Warmest Low Temperature${recDayMaxMin.rows.length ? yearSmall(`Set in ${tieText(recDayMaxMin.rows)}`) : ''}`;
    document.getElementById('recDayMaxMin').textContent = recDayMaxMin.value !== null ? convert(recDayMaxMin.value).toFixed(1) + unit : "--";

    document.getElementById('recDayMinMaxLabel').innerHTML = `${monthName} ${dReq} Record Coolest High Temperature${recDayMinMax.rows.length ? yearSmall(`Set in ${tieText(recDayMinMax.rows)}`) : ''}`;
    document.getElementById('recDayMinMax').textContent = recDayMinMax.value !== null ? convert(recDayMinMax.value).toFixed(1) + unit : "--";

    document.getElementById('recMonMaxMinLabel').innerHTML = `${monthName} Record Warmest Low Temperature${recMonMaxMin.rows.length ? yearSmall(`Set in ${tieText(recMonMaxMin.rows, r => `(${monthName} ${r.day})`)}`) : ''}`;
    document.getElementById('recMonMaxMin').textContent = recMonMaxMin.value !== null ? convert(recMonMaxMin.value).toFixed(1) + unit : "--";

    document.getElementById('recMonMinMaxLabel').innerHTML = `${monthName} Record Coolest High Temperature${recMonMinMax.rows.length ? yearSmall(`Set in ${tieText(recMonMinMax.rows, r => `(${monthName} ${r.day})`)}`) : ''}`;
    document.getElementById('recMonMinMax').textContent = recMonMinMax.value !== null ? convert(recMonMinMax.value).toFixed(1) + unit : "--";

    // PRECIPITATION TOTALS
    const precipUnit = isF ? "in" : "mm";
    const precipDecimals = isF ? 2 : 1;
    const convertPrecip = (v) => {
        if (v == null) return 0;
        const mm = v / 10;
        return isF ? parseFloat((mm * 0.0393701).toFixed(precipDecimals)) : parseFloat(mm.toFixed(precipDecimals));
    };

    // Selected month/year totals
    const monthPrecipTotal = fullDataset
        .filter(d => { const p = d.DATE.split('-'); return parseInt(p[0]) === sYear && parseInt(p[1]) === mIdx; })
        .reduce((sum, d) => sum + convertPrecip(d.PRCP), 0);

    const yearPrecipTotal = fullDataset
        .filter(d => parseInt(d.DATE.split('-')[0]) === sYear)
        .reduce((sum, d) => sum + convertPrecip(d.PRCP), 0);

    const yearLabel = sYear === systemYear ? 'Year-to-Date' : 'Annual';

    // Per-year monthly totals for the selected month (all years in dataset)
    const allYears = [...new Set(fullDataset.map(d => parseInt(d.DATE.split('-')[0])))].sort();
    const monthlyTotalsByYear = allYears.map(y => ({
        year: y,
        total: fullDataset
            .filter(d => { const p = d.DATE.split('-'); return parseInt(p[0]) === y && parseInt(p[1]) === mIdx; })
            .reduce((sum, d) => sum + convertPrecip(d.PRCP), 0)
    }));

    // Per-year annual totals (all years in dataset)
    const annualTotalsByYear = allYears.map(y => ({
        year: y,
        total: fullDataset
            .filter(d => parseInt(d.DATE.split('-')[0]) === y)
            .reduce((sum, d) => sum + convertPrecip(d.PRCP), 0)
    }));

    // Average monthly precip (period range)
    const periodMonthlyTotals = monthlyTotalsByYear.filter(r => r.year >= currentRange.start && r.year <= currentRange.end);
    const avgMonthPrecip = periodMonthlyTotals.length
        ? periodMonthlyTotals.reduce((s, r) => s + r.total, 0) / periodMonthlyTotals.length
        : null;

    // Average annual precip (period range)
    const periodAnnualTotals = annualTotalsByYear.filter(r => r.year >= currentRange.start && r.year <= currentRange.end);
    const avgYearPrecip = periodAnnualTotals.length
        ? periodAnnualTotals.reduce((s, r) => s + r.total, 0) / periodAnnualTotals.length
        : null;

    // Average precipitation by calendar month (period range) — used to find the wettest/driest normal month
    const yearMonthPrecip = {};
    fullDataset.forEach(d => {
        if (!d.DATE) return;
        const p = d.DATE.split('-');
        const y = parseInt(p[0]), m = parseInt(p[1]);
        if (y < startYear || y > endYear) return;
        if (!yearMonthPrecip[y]) yearMonthPrecip[y] = Array(13).fill(0);
        yearMonthPrecip[y][m] += convertPrecip(d.PRCP);
    });
    const yearMonthRows = Object.values(yearMonthPrecip);
    let wettestMonth = null, driestMonth = null;
    for (let m = 1; m <= 12; m++) {
        if (yearMonthRows.length === 0) break;
        const avg = yearMonthRows.reduce((s, arr) => s + arr[m], 0) / yearMonthRows.length;
        if (!wettestMonth || avg > wettestMonth.avg) wettestMonth = { month: m, avg };
        if (!driestMonth || avg < driestMonth.avg) driestMonth = { month: m, avg };
    }

    // Record monthly precip (all years)
    const recMonthMaxPrecip = findRecordRows(monthlyTotalsByYear, 'total', 'max');
    const recMonthMinPrecip = findRecordRows(monthlyTotalsByYear.filter(r => r.year < systemYear), 'total', 'min');

    // Record annual precip (all years)
    const recYearMaxPrecip = findRecordRows(annualTotalsByYear, 'total', 'max');
    const recYearMinPrecip = findRecordRows(annualTotalsByYear.filter(r => r.year < systemYear), 'total', 'min');

    // All-time record temperatures (entire dataset, any date)
    const allTimeMax = findRecordRows(fullDataset, 'TMAX', 'max');
    const allTimeMin = findRecordRows(fullDataset, 'TMIN', 'min');

    const fmtPrecip = (v) => v !== null ? v.toFixed(precipDecimals) + ' ' + precipUnit : '--';

    // "Latest Data" tags — shown when the selected month/year is the current, still-in-progress one
    let monthLatestTag = "";
    if (isCurrentPartialMonth) {
        const monthRowsSel = fullDataset.filter(d => { const p = d.DATE.split('-'); return parseInt(p[0]) === sYear && parseInt(p[1]) === mIdx; });
        const latestMonthDate = latestDateInScope(monthRowsSel, 'PRCP');
        if (latestMonthDate) monthLatestTag = yearSmall(`Latest Data: ${fmtDate(latestMonthDate)}`);
    }
    let yearLatestTag = "";
    if (sYear === systemYear) {
        const yearRowsSel = fullDataset.filter(d => parseInt(d.DATE.split('-')[0]) === sYear);
        const latestYearDate = latestDateInScope(yearRowsSel, 'PRCP');
        if (latestYearDate) yearLatestTag = yearSmall(`Latest Data: ${fmtDate(latestYearDate)}`);
    }

    // Update precip cards
    document.getElementById('precipMonthTotalLabel').innerHTML =
        `${monthName} ${sYear} Total Precipitation${monthLatestTag}`;
    document.getElementById('precipMonthTotal').textContent = fmtPrecip(monthPrecipTotal);

    document.getElementById('precipYearTotalLabel').innerHTML =
        `${sYear} ${yearLabel} Total Precipitation${yearLatestTag}`;
    document.getElementById('precipYearTotal').textContent = fmtPrecip(yearPrecipTotal);

    document.getElementById('precipAvgMonthLabel').innerHTML =
        `${monthName} Average Precipitation ${rangeHtml}`;
    document.getElementById('precipAvgMonth').textContent = fmtPrecip(avgMonthPrecip);

    document.getElementById('precipAvgYearLabel').innerHTML =
        `Average Annual Precipitation ${rangeHtml}`;
    document.getElementById('precipAvgYear').textContent = fmtPrecip(avgYearPrecip);

    const fmtMonthPrecip = (rec) => rec ? `${monthNames[rec.month - 1]} (${fmtPrecip(rec.avg)})` : '--';
    document.getElementById('wettestMonth').textContent = fmtMonthPrecip(wettestMonth);
    document.getElementById('driestMonth').textContent = fmtMonthPrecip(driestMonth);

    document.getElementById('precipRecMonthMaxLabel').innerHTML =
        `${monthName} Record Maximum Precipitation${recMonthMaxPrecip.rows.length ? yearSmall(`Set in ${tieText(recMonthMaxPrecip.rows)}`) : ''}`;
    document.getElementById('precipRecMonthMax').textContent = fmtPrecip(recMonthMaxPrecip.value);

    document.getElementById('precipRecMonthMinLabel').innerHTML =
        `${monthName} Record Minimum Precipitation${recMonthMinPrecip.rows.length ? yearSmall(`Set in ${tieText(recMonthMinPrecip.rows)}`) : ''}`;
    document.getElementById('precipRecMonthMin').textContent = fmtPrecip(recMonthMinPrecip.value);

    document.getElementById('precipRecYearMaxLabel').innerHTML =
        `Record Maximum Annual Precipitation${recYearMaxPrecip.rows.length ? yearSmall(`Set in ${tieText(recYearMaxPrecip.rows)}`) : ''}`;
    document.getElementById('precipRecYearMax').textContent = fmtPrecip(recYearMaxPrecip.value);

    document.getElementById('precipRecYearMinLabel').innerHTML =
        `Record Minimum Annual Precipitation${recYearMinPrecip.rows.length ? yearSmall(`Set in ${tieText(recYearMinPrecip.rows)}`) : ''}`;
    document.getElementById('precipRecYearMin').textContent = fmtPrecip(recYearMinPrecip.value);

    // All-time temperature records
    document.getElementById('allTimeMaxLabel').innerHTML =
        `All-Time Record Maximum Temperature${allTimeMax.rows.length ? yearSmall(`Set on ${[...new Set(allTimeMax.rows.map(r => fmtDate(r.DATE)))].join(', ')}`) : ''}`;
    document.getElementById('allTimeMax').textContent = allTimeMax.value !== null ? convert(allTimeMax.value / 10).toFixed(1) + unit : '--';

    document.getElementById('allTimeMinLabel').innerHTML =
        `All-Time Record Minimum Temperature${allTimeMin.rows.length ? yearSmall(`Set on ${[...new Set(allTimeMin.rows.map(r => fmtDate(r.DATE)))].join(', ')}`) : ''}`;
    document.getElementById('allTimeMin').textContent = allTimeMin.value !== null ? convert(allTimeMin.value / 10).toFixed(1) + unit : '--';

    // YTD PRECIPITATION
    // Cutoff: the selected date, or the latest date with precipitation data if that comes first.
    // The selected year AND the normals both stop at this same date, so a reporting lag (e.g. data
    // through Dec 6 when Dec 23 is selected) is never mistaken for a dry spell.
    const selectedMD = `${String(mIdx).padStart(2,'0')}-${String(dReq).padStart(2,'0')}`;
    let latestPrcpMD = null;
    fullDataset.forEach(d => {
        if (!d.DATE || d.PRCP == null || parseInt(d.DATE.split('-')[0]) !== sYear) return;
        const md = d.DATE.slice(5);
        if (md <= selectedMD && (!latestPrcpMD || md > latestPrcpMD)) latestPrcpMD = md;
    });
    const hasYtdData = latestPrcpMD !== null;
    const mdCutoff = latestPrcpMD || selectedMD;
    const ytdThrough = fmtMonthDay(mdCutoff);
    // Month-to-date uses the same cutoff, but only if there is data inside the selected month
    const hasMtdData = hasYtdData && parseInt(mdCutoff.slice(0, 2)) === mIdx;
    const mtdDay = hasMtdData ? parseInt(mdCutoff.slice(3)) : dReq;
    const mtdSpan = mtdDay === 1 ? `${monthName} 1` : `${monthName} 1–${mtdDay}`;
    const precipLagTag = (hasYtdData && mdCutoff < selectedMD)
        ? yearSmall(`Latest Data: ${ytdThrough}, ${sYear}`) : '';
    const noMonthDataTag = yearSmall(`No ${monthName} ${sYear} data yet`);

    const ytdPrecipTotal = fullDataset
        .filter(d => {
            const p = d.DATE.split('-');
            return parseInt(p[0]) === sYear && d.DATE.slice(5) <= mdCutoff;
        })
        .reduce((sum, d) => sum + convertPrecip(d.PRCP), 0);

    // Average YTD through the same calendar date, across the selected period range
    const ytdRangeS = currentRange.start === 0 ? startYear : currentRange.start;
    const ytdRangeE = currentRange.end >= 9000 ? endYear : currentRange.end;

    const ytdByYear = allYears
        .filter(y => y >= ytdRangeS && y <= ytdRangeE)
        .map(y => ({
            year: y,
            total: fullDataset
                .filter(d => {
                    const p = d.DATE.split('-');
                    return parseInt(p[0]) === y && d.DATE.slice(5) <= mdCutoff;
                })
                .reduce((sum, d) => sum + convertPrecip(d.PRCP), 0)
        }));

    const avgYtdPrecip = (hasYtdData && ytdByYear.length)
        ? ytdByYear.reduce((s, r) => s + r.total, 0) / ytdByYear.length
        : null;

    const ytdDelta       = avgYtdPrecip !== null ? ytdPrecipTotal - avgYtdPrecip : null;
    const ytdPctNormal   = (avgYtdPrecip !== null && avgYtdPrecip > 0) ? (ytdPrecipTotal / avgYtdPrecip) * 100 : null;
    const ytdPctAnnual   = (hasYtdData && avgYearPrecip !== null && avgYearPrecip > 0) ? (ytdPrecipTotal / avgYearPrecip) * 100 : null;

    const deltaColor = ytdDelta === null ? 'var(--sub-text)'
        : ytdDelta > 0.005 ? '#0984e3'    // surplus — blue
        : ytdDelta < -0.005 ? '#d63031'   // deficit — red
        : 'var(--sub-text)';

    const deltaSign = ytdDelta !== null && ytdDelta > 0.005 ? '+' : '';

    const ytdLabel = sYear === systemYear
        ? `${sYear} Year-to-Date Precipitation through ${ytdThrough}${precipLagTag}`
        : `${sYear} Precipitation through ${ytdThrough}${precipLagTag}`;
    const ytdAvgLabel = `Average Precipitation through ${ytdThrough} ${rangeHtml}`;

    document.getElementById('ytdPrecipLabel').innerHTML = ytdLabel;
    document.getElementById('ytdPrecip').textContent = hasYtdData ? fmtPrecip(ytdPrecipTotal) : '--';

    document.getElementById('ytdAvgPrecipLabel').innerHTML = ytdAvgLabel;
    document.getElementById('ytdAvgPrecip').textContent = avgYtdPrecip !== null ? fmtPrecip(avgYtdPrecip) : '--';

    document.getElementById('ytdDeltaLabel').innerHTML =
        `Year-to-Date Surplus / Deficit through ${ytdThrough} ${rangeHtml}`;
    const ytdDeltaEl = document.getElementById('ytdDelta');
    ytdDeltaEl.textContent = ytdDelta !== null ? `${deltaSign}${fmtPrecip(ytdDelta)}` : '--';
    ytdDeltaEl.style.color = deltaColor;

    document.getElementById('ytdPctNormalLabel').innerHTML =
        `Percent of Normal Year-to-Date through ${ytdThrough} ${rangeHtml}`;
    const ytdPctNormalEl = document.getElementById('ytdPctNormal');
    ytdPctNormalEl.textContent = ytdPctNormal !== null ? `${ytdPctNormal.toFixed(0)}%` : '--';
    ytdPctNormalEl.style.color = ytdPctNormal === null ? 'var(--sub-text)'
        : ytdPctNormal >= 110 ? '#0984e3'
        : ytdPctNormal <= 90  ? '#d63031'
        : 'var(--sub-text)';

    document.getElementById('ytdPctAnnualLabel').innerHTML =
        `Year-to-Date as % of Average Annual Precipitation ${rangeHtml}`;
    document.getElementById('ytdPctAnnual').textContent =
        ytdPctAnnual !== null ? `${ytdPctAnnual.toFixed(0)}%` : '--';

    // MONTH-TO-DATE PRECIPITATION
    // Sum from the 1st of the selected month through the selected day
    const mtdPrecipTotal = fullDataset
        .filter(d => {
            const p = d.DATE.split('-');
            return parseInt(p[0]) === sYear
                && parseInt(p[1]) === mIdx
                && parseInt(p[2]) <= mtdDay;
        })
        .reduce((sum, d) => sum + convertPrecip(d.PRCP), 0);

    // Average MTD through the same day-of-month across the selected period range
    const mtdByYear = allYears
        .filter(y => y >= ytdRangeS && y <= ytdRangeE)
        .map(y => ({
            year: y,
            total: fullDataset
                .filter(d => {
                    const p = d.DATE.split('-');
                    return parseInt(p[0]) === y
                        && parseInt(p[1]) === mIdx
                        && parseInt(p[2]) <= mtdDay;
                })
                .reduce((sum, d) => sum + convertPrecip(d.PRCP), 0)
        }));

    const avgMtdPrecip = (hasMtdData && mtdByYear.length)
        ? mtdByYear.reduce((s, r) => s + r.total, 0) / mtdByYear.length
        : null;

    const mtdDelta     = avgMtdPrecip !== null ? mtdPrecipTotal - avgMtdPrecip : null;
    const mtdPctNormal = (avgMtdPrecip !== null && avgMtdPrecip > 0) ? (mtdPrecipTotal / avgMtdPrecip) * 100 : null;

    const mtdDeltaColor = mtdDelta === null ? 'var(--sub-text)'
        : mtdDelta > 0.005 ? '#0984e3'
        : mtdDelta < -0.005 ? '#d63031'
        : 'var(--sub-text)';
    const mtdDeltaSign = mtdDelta !== null && mtdDelta > 0.005 ? '+' : '';

    document.getElementById('mtdPrecipLabel').innerHTML =
        `${mtdSpan}, ${sYear} Precipitation${hasMtdData ? precipLagTag : noMonthDataTag}`;
    document.getElementById('mtdPrecip').textContent = hasMtdData ? fmtPrecip(mtdPrecipTotal) : '--';

    document.getElementById('mtdAvgPrecipLabel').innerHTML =
        `Average ${mtdSpan} Precipitation ${rangeHtml}`;
    document.getElementById('mtdAvgPrecip').textContent =
        avgMtdPrecip !== null ? fmtPrecip(avgMtdPrecip) : '--';

    document.getElementById('mtdDeltaLabel').innerHTML =
        `${mtdSpan} Surplus / Deficit ${rangeHtml}`;
    const mtdDeltaEl = document.getElementById('mtdDelta');
    mtdDeltaEl.textContent = mtdDelta !== null ? `${mtdDeltaSign}${fmtPrecip(mtdDelta)}` : '--';
    mtdDeltaEl.style.color = mtdDeltaColor;

    document.getElementById('mtdPctNormalLabel').innerHTML =
        `Percent of Normal ${mtdSpan} Precipitation ${rangeHtml}`;
    const mtdPctNormalEl = document.getElementById('mtdPctNormal');
    mtdPctNormalEl.textContent = mtdPctNormal !== null ? `${mtdPctNormal.toFixed(0)}%` : '--';
    mtdPctNormalEl.style.color = mtdPctNormal === null ? 'var(--sub-text)'
        : mtdPctNormal >= 110 ? '#0984e3'
        : mtdPctNormal <= 90  ? '#d63031'
        : 'var(--sub-text)';

// 4. SELECTED MONTH ACTUAL AVERAGE — the selected year's average for the selected month,
    // with a "Latest Data" tag when it's the current, still-in-progress month, and a departure
    // badge comparing it against the climate-normal average for that calendar month.
    const selMonthYearData = rawMonthData.filter(d => d.year === sYear);
    const selValidDays = selMonthYearData.filter(d => d.tmin !== null || d.tmax !== null).map(d => d.day);
    let selMonthLatestTag = "";
    if (isCurrentPartialMonth && selValidDays.length > 0) {
        selMonthLatestTag = `<br><span style="font-size:0.65rem; color:var(--sub-text); font-weight:400;">Latest Data: ${monthName} ${Math.max(...selValidDays)}, ${sYear}</span>`;
    }

    const selMonthMinVals = selMonthYearData.map(r => convert(r.tmin)).filter(v => v !== null);
    const selMonthMaxVals = selMonthYearData.map(r => convert(r.tmax)).filter(v => v !== null);
    const selMonthMinAvg = selMonthMinVals.length ? selMonthMinVals.reduce((a, b) => a + b, 0) / selMonthMinVals.length : null;
    const selMonthMaxAvg = selMonthMaxVals.length ? selMonthMaxVals.reduce((a, b) => a + b, 0) / selMonthMaxVals.length : null;

    document.getElementById('currMonthMinLabel').innerHTML = `${monthName} ${sYear} Average Minimum Temperature ${selMonthLatestTag}`;
    document.getElementById('currMonthMaxLabel').innerHTML = `${monthName} ${sYear} Average Maximum Temperature ${selMonthLatestTag}`;
    document.getElementById('currMonthMin').textContent = selMonthMinAvg !== null ? selMonthMinAvg.toFixed(1) + unit : "--";
    document.getElementById('currMonthMax').textContent = selMonthMaxAvg !== null ? selMonthMaxAvg.toFixed(1) + unit : "--";

    // Departure badge: compare like with like. If the selected month only has data through, say, the
    // 6th, the normal is also averaged over the 1st-6th rather than the whole month.
    const daysInSelMonth = new Date(sYear, mIdx, 0).getDate();
    const monthDeparture = (field, actualAvg, badgeId) => {
        const days = selMonthYearData.filter(d => d[field] !== null).map(d => d.day);
        if (!days.length || actualAvg === null) { document.getElementById(badgeId).textContent = ''; return null; }
        const lastDay = Math.max(...days);
        const partial = lastDay < daysInSelMonth;
        const refRows = periodData.filter(r => r[field] !== null && (!partial || r.day <= lastDay));
        const byYear = {};
        refRows.forEach(r => { (byYear[r.year] = byYear[r.year] || []).push(convert(r[field])); });
        const yearAvgs = Object.values(byYear).map(v => v.reduce((a, b) => a + b, 0) / v.length);
        if (!refRows.length) { document.getElementById(badgeId).textContent = ''; return null; }
        const normal = refRows.reduce((t, r) => t + convert(r[field]), 0) / refRows.length;
        const span = lastDay === 1 ? `${monthName} 1` : `${monthName} 1–${lastDay}`;
        updateDepartureBadge(badgeId, actualAvg, normal.toFixed(1), yearAvgs,
            partial ? `${span} average of ${normal.toFixed(1)}${unit}` : 'monthly average');
        return { diff: actualAvg - normal, lastDay, partial };
    };
    const monthMinDepart = monthDeparture('tmin', selMonthMinAvg, 'currMonthMinDep');
    const monthMaxDepart = monthDeparture('tmax', selMonthMaxAvg, 'currMonthMaxDep');

    // YEAR-TO-DATE TEMPERATURE — the selected year's average temperature so far versus the normals
    // for the SAME stretch of the calendar (Jan 1 through the latest date with data), never the full year.
    let ytdTempDepart = null, ytdTempThrough = '';
    {
        let cutMD = null;
        fullDataset.forEach(d => {
            if (!d.DATE || parseInt(d.DATE.split('-')[0]) !== sYear || (d.TMAX == null && d.TMIN == null)) return;
            const md = d.DATE.slice(5);
            if (md <= selectedMD && (!cutMD || md > cutMD)) cutMD = md;
        });
        if (cutMD) {
            const sums = {};   // year -> { tmax: [sum, n], tmin: [sum, n] }
            fullDataset.forEach(d => {
                if (!d.DATE) return;
                const y = parseInt(d.DATE.split('-')[0]);
                if (d.DATE.slice(5) > cutMD) return;
                if (y !== sYear && (y < ytdRangeS || y > ytdRangeE)) return;
                const o = sums[y] || (sums[y] = { tmax: [0, 0], tmin: [0, 0] });
                if (d.TMAX != null) { o.tmax[0] += convert(d.TMAX / 10); o.tmax[1]++; }
                if (d.TMIN != null) { o.tmin[0] += convert(d.TMIN / 10); o.tmin[1]++; }
            });
            const yearMean = (y, f) => (sums[y] && sums[y][f][1]) ? sums[y][f][0] / sums[y][f][1] : null;
            const normalMean = (f) => {
                const v = Object.keys(sums).map(Number).filter(y => y >= ytdRangeS && y <= ytdRangeE && y !== undefined)
                    .map(y => yearMean(y, f)).filter(x => x !== null);
                return v.length ? v.reduce((p, q) => p + q, 0) / v.length : null;
            };
            const dMax = yearMean(sYear, 'tmax'), dMin = yearMean(sYear, 'tmin');
            const nMax = normalMean('tmax'), nMin = normalMean('tmin');
            if (dMax !== null && dMin !== null && nMax !== null && nMin !== null) {
                ytdTempDepart = ((dMax - nMax) + (dMin - nMin)) / 2;
                ytdTempThrough = fmtMonthDay(cutMD);
            }
        }
    }

    // SUMMARY LINE — two plain sentences: the selected month, then the year so far. Each gives the
    // average temperature and the precipitation compared with normal for the same stretch of days.
    {
        const RED = '#d63031', BLUE = '#0984e3';
        const tempClause = (diff, live) => {
            const amt = Math.abs(diff).toFixed(1);
            if (amt === '0.0') return `${live ? 'is averaging' : 'averaged'} right at normal`;
            return `${live ? 'is averaging' : 'averaged'} <b style="color:${diff > 0 ? RED : BLUE}">${amt}${unit} ${diff > 0 ? 'warmer' : 'cooler'}</b> than normal`;
        };
        const precipClause = (delta, pct, live) => {
            const verb = live ? 'is' : 'was';
            const pctText = pct !== null ? ` (${pct.toFixed(0)}% of normal)` : '';
            if (Math.abs(delta) <= 0.005) return `precipitation ${verb} right at normal${pctText}`;
            return `precipitation ${verb} <b style="color:${delta > 0 ? BLUE : RED}">${fmtPrecip(Math.abs(delta))} ${delta > 0 ? 'above' : 'below'}</b> normal${pctText}`;
        };
        const sentences = [];
        const hasMonthPrecipData = fullDataset.some(d => d.PRCP != null && d.DATE && parseInt(d.DATE.slice(0, 4)) === sYear && parseInt(d.DATE.slice(5, 7)) === mIdx);

        // Selected month
        {
            const live = isCurrentPartialMonth;
            const clauses = [];
            let tempThrough = '';
            if (monthMinDepart && monthMaxDepart) {
                const diff = (monthMinDepart.diff + monthMaxDepart.diff) / 2;
                const lastDay = Math.min(monthMinDepart.lastDay, monthMaxDepart.lastDay);
                if (monthMinDepart.partial || monthMaxDepart.partial) tempThrough = `${monthName} ${lastDay}`;
                clauses.push(`${tempClause(diff, live)}${tempThrough ? ' through ' + tempThrough : ''}`);
            }
            if (live && mtdDelta !== null) {
                const precipThrough = hasMtdData ? `${monthName} ${mtdDay}` : '';
                clauses.push(`${precipClause(mtdDelta, mtdPctNormal, true)}${precipThrough && precipThrough !== tempThrough && mtdDay < daysInSelMonth ? ' through ' + precipThrough : ''}`);
            } else if (!live && avgMonthPrecip !== null && avgMonthPrecip > 0 && hasMonthPrecipData) {
                // A finished month: compare the whole month's total with the average month
                clauses.push(precipClause(monthPrecipTotal - avgMonthPrecip, (monthPrecipTotal / avgMonthPrecip) * 100, false));
            }
            sentences.push(clauses.length ? `${monthName} ${sYear} ${clauses.join(', and ')}.`
                : `No ${monthName} ${sYear} data yet.`);
        }

        // Selected year so far
        {
            const live = sYear === systemYear;
            const clauses = [];
            if (ytdTempDepart !== null) clauses.push(tempClause(ytdTempDepart, live));
            if (ytdDelta !== null) clauses.push(precipClause(ytdDelta, ytdPctNormal, live));
            if (clauses.length) {
                const throughDate = ytdTempDepart !== null ? ytdTempThrough : ytdThrough;
                const isPartial = throughDate !== 'December 31';
                if (isPartial) clauses[0] += ` through ${throughDate}`;
                if (isPartial && clauses.length > 1 && ytdTempDepart !== null && ytdThrough !== throughDate) clauses[1] += ` through ${ytdThrough}`;
                sentences.push(`${isPartial ? 'Year to date' : 'For the full year'}, ${sYear} ${clauses.join(', and ')}.`);
            }
        }

        const sumEl = document.getElementById('summaryLine');
        sumEl.innerHTML = `${sentences.join(' ')}<span class="summary-note">Compared with ${rangeText} normals</span>`;
        sumEl.style.display = 'block';
    }

    // SELECTED MONTH & SELECTED YEAR EXTREMES — coldest low and warmest high actually observed,
    // with every date that tied listed. Month/year are the ones selected up top (e.g. November, 2026).
    const fmtMD2 = (dateStr) => { const [, m, d] = dateStr.split('-').map(Number); return `${monthNames[m - 1]} ${d}`; };
    const selYearRows = fullDataset.filter(d => d.DATE && parseInt(d.DATE.split('-')[0]) === sYear);

    const monthLow  = findRecordRows(selMonthYearData, 'tmin', 'min');
    const monthHigh = findRecordRows(selMonthYearData, 'tmax', 'max');
    const yearLow   = findRecordRows(selYearRows, 'TMIN', 'min');
    const yearHigh  = findRecordRows(selYearRows, 'TMAX', 'max');

    const monthDates = (rec) => [...new Set(rec.rows.map(r => `${monthName} ${r.day}`))].join(', ');
    const yearDates  = (rec) => [...new Set(rec.rows.map(r => fmtMD2(r.DATE)))].join(', ');
    const setOn = (txt) => txt ? yearSmall(`Set on ${txt}`) : '';

    let yearLatestExtTag = '';
    if (sYear === systemYear) {
        const latestYr = latestDateInScope(selYearRows, 'TMAX');
        if (latestYr) yearLatestExtTag = yearSmall(`Latest Data: ${fmtDate(latestYr)}`);
    }

    document.getElementById('monthExtMinLabel').innerHTML = `${monthName} ${sYear} Minimum Temperature${monthLow.rows.length ? setOn(monthDates(monthLow)) : ''}${selMonthLatestTag}`;
    document.getElementById('monthExtMaxLabel').innerHTML = `${monthName} ${sYear} Maximum Temperature${monthHigh.rows.length ? setOn(monthDates(monthHigh)) : ''}${selMonthLatestTag}`;
    document.getElementById('monthExtMin').textContent = monthLow.value !== null ? convert(monthLow.value).toFixed(1) + unit : '--';
    document.getElementById('monthExtMax').textContent = monthHigh.value !== null ? convert(monthHigh.value).toFixed(1) + unit : '--';

    document.getElementById('yearExtMinLabel').innerHTML = `${sYear} Minimum Temperature${yearLow.rows.length ? setOn(yearDates(yearLow)) : ''}${yearLatestExtTag}`;
    document.getElementById('yearExtMaxLabel').innerHTML = `${sYear} Maximum Temperature${yearHigh.rows.length ? setOn(yearDates(yearHigh)) : ''}${yearLatestExtTag}`;
    document.getElementById('yearExtMin').textContent = yearLow.value !== null ? convert(yearLow.value / 10).toFixed(1) + unit : '--';
    document.getElementById('yearExtMax').textContent = yearHigh.value !== null ? convert(yearHigh.value / 10).toFixed(1) + unit : '--';

    // 5. BOX & LINE TREND PLOTS
    const isDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const baseLayout = { 
      paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: 'rgba(0,0,0,0)',
      font: { color: isDark ? "#e0e0e0" : "#2d3436", family: 'Inter, sans-serif', size: 10 },
      yaxis: { title: unit, gridcolor: isDark ? "#333" : "#f1f2f6", zeroline: false }, 
      margin: { t: 60, b: 40, l: 40, r: 30 }, template: isDark ? 'plotly_dark' : 'plotly_white'
    };

    if(dailyRows.length > 0) {
      // Create year arrays that match the filtered temperature points
      const yearsMin = dailyRows.filter(r => r.tmin !== null).map(r => r.year);
      const yearsMax = dailyRows.filter(r => r.tmax !== null).map(r => r.year);
      const tmaxStd = getStdDev(dailyReferenceValues.tmax);
      const tminStd = getStdDev(dailyReferenceValues.tmin);
      const xYears = dailyRows.map(r => r.year);

      renderPlot('boxDiv', [
        { 
            y: dailyReferenceValues.tmin, 
            text: yearsMin, // Restores the year metadata
            type:'box', 
            name:'Minimum', 
            boxpoints: 'all', 
            jitter: 0.5, 
            pointpos: -1.8, 
            marker: {color: '#74b9ff'},
            hovertemplate: 'Year: %{text}<br>Temp: %{y:.1f}' + unit + '<extra></extra>'
        },
        { 
            y: dailyReferenceValues.tmax, 
            text: yearsMax, // Restores the year metadata
            type:'box', 
            name:'Maximum', 
            boxpoints: 'all', 
            jitter: 0.5, 
            pointpos: 1.8, 
            marker: {color: '#ff7675'},
            hovertemplate: 'Year: %{text}<br>Temp: %{y:.1f}' + unit + '<extra></extra>'
        }
      ], { ...baseLayout, showlegend: false, title: {
            text: `<b>${monthName} ${dReq} Temperature Distribution (${rangeText})</b><br>${lastStation.name}, ${lastStation.state}`,
            x: 0.5,
            xanchor: 'center'
      }
        });
      renderPlot('lineDiv', [
          // --- LAYER 1: Normal Range Ribbons (Background) ---
          {
              x: xYears.concat([...xYears].reverse()),
              y: Array(xYears.length).fill(parseFloat(finalAvgMax) + tmaxStd)
                  .concat(Array(xYears.length).fill(parseFloat(finalAvgMax) - tmaxStd).reverse()),
              fill: 'toself',
              fillcolor: 'rgba(255, 118, 117, 0.1)',
              line: {color: 'transparent'},
              name: 'Normal Range (Max)',
              showlegend: false, // Cleaner: hide the "shading" from the legend
              hoverinfo: 'skip'
          },
          {
              x: xYears.concat([...xYears].reverse()),
              y: Array(xYears.length).fill(parseFloat(finalAvgMin) + tminStd)
                  .concat(Array(xYears.length).fill(parseFloat(finalAvgMin) - tminStd).reverse()),
              fill: 'toself',
              fillcolor: 'rgba(116, 185, 255, 0.1)',
              line: {color: 'transparent'},
              name: 'Normal Range (Min)',
              showlegend: false, // Cleaner: hide the "shading" from the legend
              hoverinfo: 'skip'
          },
          // --- LAYER 2: Dashed Normal Reference Lines ---
          {
              x: xYears,
              y: Array(xYears.length).fill(finalAvgMin),
              type: 'scatter', mode: 'lines',
              name: `Normal Min Temp (${rangeText})`,
              line: {color: '#74b9ff', dash: 'dot', width: 1.5},
              legendrank: 1001,
              connectgaps: true, hoverinfo: 'skip'
          },
          {
              x: xYears,
              y: Array(xYears.length).fill(finalAvgMax),
              type: 'scatter', mode: 'lines',
              name: `Normal Max Temp (${rangeText})`,
              line: {color: '#ff7675', dash: 'dot', width: 1.5},
              legendrank: 1000, // Higher number = pushes to the end of the legend
              connectgaps: true, hoverinfo: 'skip'
          },

          // --- LAYER 3: Historical Data Lines (Foreground) ---
          { 
              x: xYears, 
              y: dailyReferenceValues.tmin, 
              text: dailyRows.map(r => getSigmaClassification(convert(r.tmin), finalAvgMin, dailyReferenceValues.tmin)),
              type: 'scatter', 
              name: 'Minimum Temperature', 
              line: {color: '#74b9ff', width: 2},
              legendrank: 11,
              hovertemplate: 'Year: %{x}<br>Temp: %{y:.1f}' + unit + '<br><b>%{text}</b><extra></extra>'
          },
          { 
              x: xYears, 
              y: dailyReferenceValues.tmax, 
              text: dailyRows.map(r => getSigmaClassification(convert(r.tmax), finalAvgMax, dailyReferenceValues.tmax)),
              type: 'scatter', 
              name: 'Maximum Temperature', 
              line: {color: '#ff7675', width: 2},
              legendrank: 10, // Lower number = stays at the front
              hovertemplate: 'Year: %{x}<br>Temp: %{y:.1f}' + unit + '<br><b>%{text}</b><extra></extra>'
          }

      ], { 
          ...baseLayout, 
          title: {
            text: `<b>${monthName} ${dReq} Temperature Historical Trend (${rangeText})</b><br>${lastStation.name}, ${lastStation.state}`,
            x: 0.5,
            xanchor: 'center',
          },
            margin: { ...baseLayout.margin, b: 80 },
            legend: { orientation: 'h', x: 0.5, xanchor: 'center', y: -0.4 }
      });
    }
    // 6. CONTEXT WINDOW — 6 years total, ideally 3 years each side.
    //    If selected date is recent, cap the forward end at today and
    //    redistribute unused forward days to the backward window.
    const selectedDate = new Date(sYear, mIdx - 1, dReq, 12);
    const today = new Date(); today.setHours(23, 59, 59, 0);
    const TOTAL_DAYS = 6 * 365;
    const idealForwardMs = selectedDate.getTime() + 3 * 365 * 86400000;
    const actualForwardMs = Math.min(idealForwardMs, today.getTime());
    const forwardDays = Math.round((actualForwardMs - selectedDate.getTime()) / 86400000);
    const backwardDays = TOTAL_DAYS - forwardDays;

    const windowDates = [];
    for (let i = -backwardDays; i <= forwardDays; i++) {
        const d = new Date(selectedDate.getTime() + i * 86400000);
        windowDates.push(d.toISOString().split('T')[0]);
    }

    // Fast data lookup by date string
    const dataByDate = {};
    fullDataset.forEach(r => { if (r.DATE) dataByDate[r.DATE] = r; });

    // Rows for each window date (null for missing/future dates)
    const windowRows = windowDates.map(iso => dataByDate[iso] || null);

    // Efficient: precompute M/D averages only once per unique calendar day (≤366)
    const rangeS = currentRange.start === 0 ? 1900 : currentRange.start;
    const rangeE = currentRange.end >= 9000 ? currYear - 1 : currentRange.end;
    const mdAvgCache = {};
    [...new Set(windowDates.map(d => d.slice(5)))].forEach(md => {
        const [m, day] = md.split('-').map(Number);
        const matches = fullDataset.filter(row => {
            const p = row.DATE.toString().split('-');
            return parseInt(p[1]) === m && parseInt(p[2]) === day &&
                   parseInt(p[0]) >= rangeS && parseInt(p[0]) <= rangeE;
        });
        const tmaxVals = matches.map(r => r.TMAX == null ? null : convert(r.TMAX / 10)).filter(v => v !== null);
        const tminVals = matches.map(r => r.TMIN == null ? null : convert(r.TMIN / 10)).filter(v => v !== null);
        mdAvgCache[md] = {
            avgMax: tmaxVals.length ? tmaxVals.reduce((a, b) => a + b, 0) / tmaxVals.length : null,
            avgMin: tminVals.length ? tminVals.reduce((a, b) => a + b, 0) / tminVals.length : null,
            stdMax: getStdDev(tmaxVals),
            stdMin: getStdDev(tminVals)
        };
    });

    const historicalAverages = windowDates.map(iso => mdAvgCache[iso.slice(5)]);

    // --- 7. UPDATED GATEKEEPER: LIVE OR HISTORICAL OBSERVATION ---
    const todayBtn = document.getElementById('todayBtn');
    const isToday = (mIdx === (todayDate.getMonth() + 1)) && (dReq === todayDate.getDate()) && (sYear === systemYear);

    if (isToday) {
        todayBtn.classList.add('is-today');
        liveRow.style.display = 'flex';
        document.getElementById('liveMinLabel').innerHTML = `Today's Observed / Forecast Minimum Temperature`;
        document.getElementById('liveMaxLabel').innerHTML = `Today's Observed / Forecast Maximum Temperature`;
        document.getElementById('liveMin').textContent = '…';
        document.getElementById('liveMax').textContent = '…';
        document.getElementById('liveMinDep').textContent = 'Fetching live data…';
        document.getElementById('liveMaxDep').textContent = 'Fetching live data…';
        fetchLiveComparison(lastStation.lat, lastStation.lon, finalAvgMax, finalAvgMin);
    } else {
        todayBtn.classList.remove('is-today');
        const historicalObs = rawMonthData.find(d => d.year === sYear && d.day === dReq);
        const liveRow = document.getElementById('liveRow');

        if (historicalObs && (historicalObs.tmin !== null || historicalObs.tmax !== null)) {
            liveRow.style.display = 'flex';
            
            const dispHigh = convert(historicalObs.tmax);
            const dispLow = convert(historicalObs.tmin);
            const datePrefix = `${monthName} ${dReq}, ${sYear}`;

            document.getElementById('liveMin').textContent = dispLow !== null ? dispLow.toFixed(1) + unit : "--";
            document.getElementById('liveMax').textContent = dispHigh !== null ? dispHigh.toFixed(1) + unit : "--";

            document.getElementById('liveMinLabel').innerHTML = `${datePrefix} Observed Minimum Temperature`;
            document.getElementById('liveMaxLabel').innerHTML = `${datePrefix} Observed Maximum Temperature`;

            updateDepartureBadge('liveMinDep', dispLow, finalAvgMin, dailyReferenceValues.tmin);
            updateDepartureBadge('liveMaxDep', dispHigh, finalAvgMax, dailyReferenceValues.tmax);
        } else {
            liveRow.style.display = 'none';
        }
    }
    // FROST / FREEZE MEDIAN DATES — respects selected period range
    const frostRangeS = currentRange.start === 0 ? startYear : currentRange.start;
    const frostRangeE = currentRange.end >= 9000 ? endYear : currentRange.end;

    const frostThresholds = [
        { key: 'Frost', labelPre: 'Frost',       f: 36, lastId: 'lastFrost',      firstId: 'firstFrost',      lastLbl: 'lastFrostLabel',      firstLbl: 'firstFrostLabel'      },
        { key: 'Freeze', labelPre: 'Freeze',      f: 32, lastId: 'lastFreeze',     firstId: 'firstFreeze',     lastLbl: 'lastFreezeLabel',     firstLbl: 'firstFreezeLabel'     },
        { key: 'HardFreeze', labelPre: 'Hard Freeze', f: 28, lastId: 'lastHardFreeze', firstId: 'firstHardFreeze', lastLbl: 'lastHardFreezeLabel', firstLbl: 'firstHardFreezeLabel' },
    ];
    const frostUnitNote = (f) => {
        const c = Math.round((f - 32) * 5/9);
        return yearSmall(`≤${f}°F / ${c}°C`);
    };
    const noFrostMsg = (type) => `No ${type.toLowerCase()} at this location`;

    const tminByYear = groupTminByYear();
    const fmtMD = (md) => { const [m, d] = md.split('-').map(Number); return `${monthNames[m - 1]} ${d}`; };

    frostThresholds.forEach(({ key, labelPre, f, lastId, firstId, lastLbl, firstLbl }) => {
        // Record earliest/latest dates (all years), with every tied year listed
        [['spring', 'Spring', 'Last Spring'], ['fall', 'Fall', 'First Fall']].forEach(([season, idSeason, lblSeason]) => {
            const rec = frostRecordDates(tminByYear, f, season);
            [['early', 'Early', 'Earliest'], ['late', 'Late', 'Latest']].forEach(([which, idWhich, lblWhich]) => {
                const id = `rec${idSeason}${key}${idWhich}`;
                const c = Math.round((f - 32) * 5/9);
                const hasRec = rec && rec !== 'none';
                const setIn = hasRec ? ` · Set in ${tieText(rec[which].rows)}` : '';
                document.getElementById(id + 'Label').innerHTML =
                    `Record ${lblWhich} ${lblSeason} ${labelPre} Date ${yearSmall(`≤${f}°F / ${c}°C${setIn}`)}`;
                document.getElementById(id).textContent =
                    rec === 'none' ? noFrostMsg(labelPre) : rec === null ? '--' : fmtMD(rec[which].md);
            });
        });

        const springResult = medianFrostDate(f, 'spring', frostRangeS, frostRangeE);
        const fallResult   = medianFrostDate(f, 'fall',   frostRangeS, frostRangeE);

        document.getElementById(lastLbl).innerHTML =
            `Average Last Spring ${labelPre} Date ${frostUnitNote(f)} ${rangeHtml}`;
        document.getElementById(lastId).textContent =
            springResult === 'none' ? noFrostMsg(labelPre)
            : springResult === null ? '--'
            : springResult;

        document.getElementById(firstLbl).innerHTML =
            `Average First Fall ${labelPre} Date ${frostUnitNote(f)} ${rangeHtml}`;
        document.getElementById(firstId).textContent =
            fallResult === 'none' ? noFrostMsg(labelPre)
            : fallResult === null ? '--'
            : fallResult;
    });

    renderWindowCharts(windowRows, historicalAverages, sYear, windowDates, rangeText, selectedDate);
    renderClimatograph(rangeText);
    renderDailyClimatograph(rangeText, sYear);
    updateThresholdCard();
    updateDateThresholdCard();
    hideSpinner();
}

function updateDateThresholdCard() {
    if (!fullDataset) return;
    const isF = document.getElementById('unitToggle').checked;
    const unit = isF ? "°F" : "°C";
    const convert = (v) => (v == null ? null : (isF ? (v * 9/5 + 32) : v));
    const sYear = parseInt(document.getElementById('yearSelect').value);

    const which = document.getElementById('dateThreshWhich').value;     // 'first' | 'last'
    const compare = document.getElementById('dateThreshCompare').value; // 'above' | 'below'
    const field = document.getElementById('dateThreshField').value;     // 'TMAX' | 'TMIN'
    const season = document.getElementById('dateThreshSeason').value;   // 'all' | 'spring' (Jan-Jun) | 'fall' (Jul-Dec)
    const threshold = parseFloat(document.getElementById('dateThreshTemp').value);

    // Same spring/fall split the frost & freeze cards use: spring = Jan-Jun, fall = Jul-Dec
    const seasonStart = season === 'fall' ? '07-01' : '01-01';
    const seasonEnd = season === 'spring' ? '06-30' : '12-31';
    const seasonSuffix = season === 'spring' ? ', Jan–Jun' : season === 'fall' ? ', Jul–Dec' : '';
    const inSeason = (dateStr) => { const md = dateStr.slice(5); return md >= seasonStart && md <= seasonEnd; };

    const whichLabel = which === 'first' ? 'Earliest' : 'Latest';
    const compareLabel = compare === 'above' ? 'Above' : 'Below';
    const fieldLabel = field === 'TMAX' ? 'Max Temp' : 'Min Temp';

    document.getElementById('dateThreshUnitLabel').textContent = unit;

    const resultLabelEl = document.getElementById('dateThreshResultLabel');
    const resultEl = document.getElementById('dateThreshResult');
    const normalLabelEl = document.getElementById('dateThreshNormalLabel');
    const normalEl = document.getElementById('dateThreshNormal');
    const depEl = document.getElementById('dateThreshDep');
    const rangeEl = document.getElementById('dateThreshRange');
    const latestEl = document.getElementById('dateThreshLatestData');

    // Latest data date for the selected year, so it's clear how much of the year was searched
    let latestDate = null;
    fullDataset.forEach(d => {
        if (d.DATE && parseInt(d.DATE.split('-')[0]) === sYear && (!latestDate || d.DATE > latestDate)) latestDate = d.DATE;
    });
    if (latestDate) {
        const [ly, lm, ld] = latestDate.split('-').map(Number);
        latestEl.textContent = `Latest Data for ${sYear}: ${monthNames[lm - 1]} ${ld}, ${ly}`;
    } else {
        latestEl.textContent = `No data available for ${sYear}`;
    }

    if (isNaN(threshold)) {
        resultEl.textContent = '--';
        normalEl.textContent = '--';
        depEl.textContent = '';
        rangeEl.textContent = '';
        return;
    }

    // Leap-year-proof day index: every date maps onto the same non-leap calendar (Feb 29 -> Feb 28),
    // so averaging, the displayed average date, and the earlier/later difference all agree exactly.
    const calDoy = (dateStr) => {
        const [, m, d] = dateStr.split('-').map(Number);
        const day = (m === 2 && d === 29) ? 28 : d;
        return Math.round((new Date(2023, m - 1, day) - new Date(2023, 0, 1)) / 86400000) + 1;
    };

    const meets = (v) => compare === 'above' ? v > threshold : v < threshold;
    const fmtLong = (dateStr) => {
        const [y, m, d] = dateStr.split('-').map(Number);
        return `${monthNames[m - 1]} ${d}, ${y}`;
    };
    const small = (text) => `<br><span style="font-size:0.65rem; color:var(--sub-text); font-weight:400; text-transform:none;">${text}</span>`;

    // For every year: the first and last date (ISO strings sort chronologically) that meets the condition,
    // plus which years have any usable data at all (so "reached in N of M years" is meaningful)
    const rangeS = currentRange.start === 0 ? 1900 : currentRange.start;
    const rangeE = currentRange.end >= 9000 ? currYear - 1 : currentRange.end;
    const rangeText = currentRange.start === 0 ? 'All Data' : `${currentRange.start}-${currentRange.end}`;

    const perYear = {};
    const yearsWithData = new Set();
    fullDataset.forEach(d => {
        if (!d.DATE || !inSeason(d.DATE)) return;
        const raw = d[field];
        if (raw == null) return;
        const y = parseInt(d.DATE.split('-')[0]);
        yearsWithData.add(y);
        if (!meets(convert(raw / 10))) return;
        const rec = perYear[y] || (perYear[y] = { first: d.DATE, last: d.DATE });
        if (d.DATE < rec.first) rec.first = d.DATE;
        if (d.DATE > rec.last) rec.last = d.DATE;
    });

    // Selected year
    const selDate = perYear[sYear] ? perYear[sYear][which] : null;
    resultLabelEl.textContent = `${whichLabel} Date ${compareLabel} ${threshold}${unit} (${fieldLabel}${seasonSuffix}) in ${sYear}`;
    if (selDate) {
        resultEl.textContent = fmtLong(selDate);
    } else if (!yearsWithData.has(sYear)) {
        // No data inside the chosen season for this year — either it hasn't started yet, or there's none
        resultEl.textContent = (latestDate && latestDate.slice(5) < seasonStart) ? 'Season not started' : '--';
    } else {
        const partial = latestDate && latestDate.slice(5) < seasonEnd;
        resultEl.textContent = partial ? 'Not yet reached' : 'Not reached';
    }

    // Normal — average day-of-year across the normals-period years that reached the threshold
    const normalYears = [...yearsWithData].filter(y => y >= rangeS && y <= rangeE);
    const reachedYears = normalYears.filter(y => perYear[y]);
    normalLabelEl.innerHTML = `Average ${whichLabel} Date ${compareLabel} ${threshold}${unit} (${fieldLabel}${seasonSuffix}) — ${rangeText}` +
        (normalYears.length ? small(`Threshold met at least once in ${reachedYears.length} of ${normalYears.length} years`) : '');

    let avgDoy = null;
    rangeEl.style.color = 'var(--sub-text)';
    if (reachedYears.length) {
        const doys = reachedYears.map(y => calDoy(perYear[y][which]));
        avgDoy = doys.reduce((s, v) => s + v, 0) / doys.length;
        normalEl.textContent = doyToDateStr(Math.round(avgDoy));
        // Show the spread so it's clear what the average is made of
        rangeEl.textContent = `Ranged from ${doyToDateStr(Math.min(...doys))} to ${doyToDateStr(Math.max(...doys))}`;
    } else {
        normalEl.textContent = normalYears.length ? 'Never reached' : '--';
        rangeEl.textContent = '';
    }

    // Departure of the selected year's date from the average date
    const seasonOpen = which === 'last' && latestDate && latestDate.slice(5) < seasonEnd;
    if (selDate && avgDoy !== null && seasonOpen && calDoy(selDate) < avgDoy) {
        // Could still happen again later in the season, so "earlier than average" would be premature
        depEl.style.color = 'var(--sub-text)';
        depEl.textContent = `Latest so far, data runs through ${doyToDateStr(calDoy(latestDate))}`;
    } else if (selDate && avgDoy !== null) {
        const diff = Math.round(calDoy(selDate) - avgDoy);
        depEl.style.color = 'var(--sub-text)';
        if (diff === 0) depEl.textContent = 'On the average date';
        else depEl.textContent = `${Math.abs(diff)} day${Math.abs(diff) === 1 ? '' : 's'} ${diff < 0 ? 'earlier' : 'later'} than the average date`;
    } else {
        depEl.textContent = '';
    }
}

function updateThresholdCard() {
    if (!fullDataset) return;
    const isF = document.getElementById('unitToggle').checked;
    const unit = isF ? "°F" : "°C";
    const convert = (v) => (v == null ? null : (isF ? (v * 9/5 + 32) : v));
    const sYear = parseInt(document.getElementById('yearSelect').value);

    const compare = document.getElementById('threshCompare').value; // 'above' | 'below'
    const field = document.getElementById('threshField').value; // 'TMAX' | 'TMIN'
    const fieldLabel = field === 'TMAX' ? 'Max Temp' : 'Min Temp';
    const threshold = parseFloat(document.getElementById('threshTemp').value);

    document.getElementById('threshUnitLabel').textContent = unit;

    const countLabelEl = document.getElementById('threshCountLabel');
    const countEl = document.getElementById('threshCount');
    const normalLabelEl = document.getElementById('threshNormalLabel');
    const normalEl = document.getElementById('threshNormal');
    const depEl = document.getElementById('threshDep');
    const latestEl = document.getElementById('threshLatestData');

    // Latest data date available for the selected year, so it's clear how much of the year is counted
    const yearRowsAll = fullDataset.filter(d => d.DATE && parseInt(d.DATE.split('-')[0]) === sYear);
    let latestDate = null;
    yearRowsAll.forEach(d => { if (!latestDate || d.DATE > latestDate) latestDate = d.DATE; });
    if (latestDate) {
        const [ly, lm, ld] = latestDate.split('-').map(Number);
        latestEl.textContent = `Latest Data for ${sYear}: ${monthNames[lm - 1]} ${ld}, ${ly}`;
    } else {
        latestEl.textContent = `No data available for ${sYear}`;
    }

    if (isNaN(threshold)) {
        countEl.textContent = '--';
        normalEl.textContent = '--';
        depEl.textContent = '';
        return;
    }

    const meetsCondition = (v) => compare === 'above' ? v > threshold : v < threshold;
    const compareLabel = compare === 'above' ? 'Above' : 'Below';

    // Count of qualifying days for the selected year
    const yearRows = fullDataset.filter(d => d.DATE && parseInt(d.DATE.split('-')[0]) === sYear);
    const yearVals = yearRows.map(d => convert(d[field] != null ? d[field] / 10 : null)).filter(v => v !== null);
    const yearCount = yearVals.filter(meetsCondition).length;

    // Normal — average qualifying-day count per year across the selected climate-normal period
    const rangeS = currentRange.start === 0 ? 1900 : currentRange.start;
    const rangeE = currentRange.end >= 9000 ? currYear - 1 : currentRange.end;
    const rangeText = currentRange.start === 0 ? 'All Data' : `${currentRange.start}-${currentRange.end}`;

    // If the selected year's data stops partway through, count each normals year through that same
    // date too, so a year in progress is not compared against full 365-day counts.
    let fieldLatestMD = null;
    yearRows.forEach(d => { const md = d.DATE.slice(5); if (d[field] != null && (!fieldLatestMD || md > fieldLatestMD)) fieldLatestMD = md; });
    const partialYear = fieldLatestMD !== null && fieldLatestMD < '12-31';
    const throughText = partialYear ? `${monthNames[parseInt(fieldLatestMD.slice(0, 2)) - 1]} ${parseInt(fieldLatestMD.slice(3))}` : '';

    const countsByYear = {}, fullCountsByYear = {};
    fullDataset.forEach(d => {
        if (!d.DATE) return;
        const y = parseInt(d.DATE.split('-')[0]);
        if (y < rangeS || y > rangeE) return;
        const raw = d[field];
        if (raw == null) return;
        if (!(y in fullCountsByYear)) { fullCountsByYear[y] = 0; countsByYear[y] = 0; }
        if (!meetsCondition(convert(raw / 10))) return;
        fullCountsByYear[y]++;
        if (!partialYear || d.DATE.slice(5) <= fieldLatestMD) countsByYear[y]++;
    });
    const meanOf = (obj) => { const v = Object.values(obj); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    const avgCount = meanOf(countsByYear);
    const avgFullCount = meanOf(fullCountsByYear);

    countLabelEl.textContent = `Days ${compareLabel} ${threshold}${unit} (${fieldLabel}) in ${sYear}${partialYear ? ` through ${throughText}` : ''}`;
    countEl.textContent = fieldLatestMD ? `${yearCount} days` : '--';

    normalLabelEl.textContent = `Average Days ${compareLabel} ${threshold}${unit} (${fieldLabel})${partialYear ? ` through ${throughText}` : ''} — ${rangeText}`;
    normalEl.textContent = avgCount !== null ? `${avgCount.toFixed(1)} days` : '--';
    const fullYearEl = document.getElementById('threshFullYear');
    fullYearEl.style.color = 'var(--sub-text)';
    fullYearEl.textContent = (partialYear && avgFullCount !== null) ? `Full-year average: ${avgFullCount.toFixed(1)} days` : '';

    if (!fieldLatestMD || avgCount === null || avgCount === 0) {
        depEl.textContent = '';
    } else {
        const diff = yearCount - avgCount;
        const pct = (yearCount / avgCount) * 100;
        const sign = diff > 0 ? '+' : '';
        depEl.textContent = `${sign}${diff.toFixed(1)} days vs. normal (${pct.toFixed(0)}% of normal)`;
        if (diff > 0.05) depEl.style.color = 'var(--max-color)';
        else if (diff < -0.05) depEl.style.color = 'var(--min-color)';
        else depEl.style.color = 'var(--sub-text)';
    }
}

function renderWindowCharts(windowRows, histAverages, sYear, dates, rangeText, selectedDate) {
    const isF = document.getElementById('unitToggle').checked;
    const isDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const tempUnit = isF ? "°F" : "°C";
    const precipUnit = isF ? "in" : "mm";
    const precipDecimals = isF ? 2 : 1;

    const convertTemp = (v) => (v === null || v === undefined ? null : (isF ? (v * 9/5 + 32) : v));
    const convertPrecip = (v) => {
        if (v == null) return null;
        const mm = v / 10;
        const val = isF ? mm * 0.0393701 : mm;
        return val > 0 ? parseFloat(val.toFixed(precipDecimals)) : null;
    };

    const selISO = selectedDate.toISOString().split('T')[0];
    const viewStart = new Date(selectedDate.getTime() - 30 * 86400000).toISOString().split('T')[0];
    const viewEnd   = new Date(selectedDate.getTime() + 30 * 86400000).toISOString().split('T')[0];

    // Jan 1 year annotations
    const jan1Annotations = dates
        .filter(d => d.slice(5) === '01-01')
        .map(d => ({
            x: d, yref: 'paper', y: 0.99, yanchor: 'top',
            text: `<b>${d.slice(0, 4)}</b>`,
            showarrow: false, xanchor: 'center',
            font: { size: 10, color: isDark ? '#a0a0a0' : '#636e72' }
        }));

    // Ribbon math — null-safe
    const xDouble = dates.concat([...dates].reverse());
    const maxRibbonY = histAverages.map(h => h.avgMax !== null ? h.avgMax + h.stdMax : null)
        .concat([...histAverages].reverse().map(h => h.avgMax !== null ? h.avgMax - h.stdMax : null));
    const minRibbonY = histAverages.map(h => h.avgMin !== null ? h.avgMin + h.stdMin : null)
        .concat([...histAverages].reverse().map(h => h.avgMin !== null ? h.avgMin - h.stdMin : null));

    const tmaxData = windowRows.map(r => r ? convertTemp(r.TMAX != null ? r.TMAX / 10 : null) : null);
    const tminData = windowRows.map(r => r ? convertTemp(r.TMIN != null ? r.TMIN / 10 : null) : null);

    const tempTraces = [
        { x: xDouble, y: maxRibbonY, fill: 'toself', fillcolor: 'rgba(255,118,117,0.1)', line: {color:'transparent'}, name: 'Normal Range (Max)', showlegend: false, hoverinfo: 'skip' },
        { x: xDouble, y: minRibbonY, fill: 'toself', fillcolor: 'rgba(116,185,255,0.1)', line: {color:'transparent'}, name: 'Normal Range (Min)', showlegend: false, hoverinfo: 'skip' },
        {
            x: dates, y: tmaxData,
            text: tmaxData.map((v, i) => v !== null ? getSigmaClassification(v, histAverages[i].avgMax, dailyReferenceValues.tmax) : ''),
            name: 'Observed Maximum', mode: 'lines+markers',
            line: {color: '#ff7675', width: 2}, marker: {size: 4},
            connectgaps: false,
            hovertemplate: 'Date: %{x}<br>Temp: %{y:.1f}' + tempUnit + '<br><b>%{text}</b><extra></extra>'
        },
        {
            x: dates, y: tminData,
            text: tminData.map((v, i) => v !== null ? getSigmaClassification(v, histAverages[i].avgMin, dailyReferenceValues.tmin) : ''),
            name: 'Observed Minimum', mode: 'lines+markers',
            line: {color: '#74b9ff', width: 2}, marker: {size: 4},
            connectgaps: false,
            hovertemplate: 'Date: %{x}<br>Temp: %{y:.1f}' + tempUnit + '<br><b>%{text}</b><extra></extra>'
        },
        { x: dates, y: histAverages.map(h => h.avgMax), name: 'Normal Maximum', mode: 'lines', line: {color:'#ff7675', dash:'dot', width:1.5}, hovertemplate: 'Normal Max<br>%{x}: %{y:.1f}' + tempUnit + '<extra></extra>' },
        { x: dates, y: histAverages.map(h => h.avgMin), name: 'Normal Minimum', mode: 'lines', line: {color:'#74b9ff', dash:'dot', width:1.5}, hovertemplate: 'Normal Min<br>%{x}: %{y:.1f}' + tempUnit + '<extra></extra>' }
    ];

    // Compute temperature y-axis range from actual data + normals, with 10% padding
    const allTempVals = [
        ...tmaxData.filter(v => v !== null),
        ...tminData.filter(v => v !== null),
        ...histAverages.map(h => h.avgMax).filter(v => v !== null),
        ...histAverages.map(h => h.avgMin).filter(v => v !== null)
    ];
    const tempMin = allTempVals.length ? Math.min(...allTempVals) : (isF ? -20 : -30);
    const tempMax = allTempVals.length ? Math.max(...allTempVals) : (isF ? 120 : 50);
    const tempPad = (tempMax - tempMin) * 0.10;
    const yTempRange = [tempMin - tempPad, tempMax + tempPad];

    const rangeselectorStyle = {
        bgcolor: isDark ? '#2d2d2d' : '#f0f0f0',
        activecolor: '#007bff',
        bordercolor: isDark ? '#444' : '#ccc',
        font: { color: isDark ? '#e0e0e0' : '#2d3436', size: 11 }
    };

    const rangeselectorButtons = [
        { count: 1,  label: '1M',  step: 'month', stepmode: 'backward' },
        { count: 3,  label: '3M',  step: 'month', stepmode: 'backward' },
        { count: 6,  label: '6M',  step: 'month', stepmode: 'backward' },
        { count: 1,  label: '1Y',  step: 'year',  stepmode: 'backward' },
        {            label: 'All', step: 'all' }
    ];

    const baseLayout = {
        paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: 'rgba(0,0,0,0)',
        font: { color: isDark ? '#e0e0e0' : '#636e72', family: 'Inter, sans-serif', size: 11 },
        dragmode: 'pan',
        xaxis: {
            type: 'date',
            range: [viewStart, viewEnd],
            tickangle: -45,
            gridcolor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)',
            automargin: true,
            rangeslider: { visible: false },
            rangeselector: { buttons: rangeselectorButtons, ...rangeselectorStyle, x: 0, y: 1.01, yanchor: 'bottom' }
        },
        margin: { t: 105, b: 80, l: 55, r: 20 },
        legend: { orientation: 'h', x: 0.5, xanchor: 'center', y: -0.45 },
        hovermode: 'closest',
        annotations: jan1Annotations
    };

    const plotConfig = {
        scrollZoom: true,
        displayModeBar: window.innerWidth >= 600, // its icons cover the chart title on phones
        modeBarButtonsToRemove: ['select2d','lasso2d','autoScale2d','resetScale2d','toImage','zoomIn2d','zoomOut2d'],
        displaylogo: false
    };

    renderPlot('windowTempDiv', tempTraces, {
        ...baseLayout,
        title: { text: `<b>${sYear} Temperature vs ${rangeText} Normals</b><br>${lastStation.name}, ${lastStation.state}`, x: 0.5, xanchor: 'center', y: 0.96, yanchor: 'top' },
        yaxis: { title: tempUnit, range: yTempRange, gridcolor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)' }
    }, plotConfig);

    // Precipitation
    const precipData = windowRows.map(r => r ? convertPrecip(r.PRCP) : null);
    const maxPrecip = Math.max(0, ...precipData.filter(v => v !== null));
    const precipYMax = maxPrecip > 0 ? maxPrecip * 1.15 : 1;

    const precipTrace = {
        x: dates, y: precipData,
        type: 'bar',
        marker: { color: '#0984e3', opacity: 0.7, line: { width: 0 } },
        name: 'Daily Precip',
        hovertemplate: `%{x}<br>%{y} ${precipUnit}<extra></extra>`
    };

    const calcVisiblePrecip = (r0, r1) => {
        let total = 0;
        for (let i = 0; i < dates.length; i++) {
            if (dates[i] >= r0 && dates[i] <= r1 && precipData[i] !== null) total += precipData[i];
        }
        return total.toFixed(precipDecimals) + ' ' + precipUnit;
    };

    const precipTitle = (total) =>
        `<b>${sYear} Precipitation (Total: ${total})</b><br>${lastStation.name}, ${lastStation.state}`;

    const initialTotal = calcVisiblePrecip(viewStart, viewEnd);

    renderPlot('windowPrecipDiv', [precipTrace], {
        ...baseLayout,
        title: { text: precipTitle(initialTotal), x: 0.5, xanchor: 'center', y: 0.96, yanchor: 'top' },
        yaxis: {
            title: precipUnit,
            range: [0, precipYMax],
            fixedrange: true,       // lock y — prevents negative zoom and hover artifacts
            gridcolor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)',
            zeroline: false
        }
    }, plotConfig);

    // Update precip title on zoom/pan — flag prevents the title relayout from re-triggering itself
    const precipDiv = document.getElementById('windowPrecipDiv');
    precipDiv.removeAllListeners && precipDiv.removeAllListeners('plotly_relayout');
    let precipTitleTimer = null;
    let precipTitleUpdating = false;
    precipDiv.on('plotly_relayout', (ev) => {
        if (precipTitleUpdating) return;
        const r0 = (ev['xaxis.range[0]'] || '').split(' ')[0];
        const r1 = (ev['xaxis.range[1]'] || '').split(' ')[0];
        if (!r0 || !r1) return;
        clearTimeout(precipTitleTimer);
        precipTitleTimer = setTimeout(() => {
            precipTitleUpdating = true;
            Plotly.relayout('windowPrecipDiv', { 'title.text': precipTitle(calcVisiblePrecip(r0, r1)) })
                .then(() => { precipTitleUpdating = false; });
        }, 200);
    });

    resizeChart('windowTempDiv');
    resizeChart('windowPrecipDiv');
}

  
  window.addEventListener('resize', () => { 
      const charts = ['boxDiv', 'lineDiv', 'windowTempDiv', 'windowPrecipDiv', 'climatoDiv', 'dailyClimatoDiv'];
      charts.forEach(id => {
          const el = document.getElementById(id);
          resizeChart(id);
      });
  });

  function renderClimatograph(rangeText) {
    if (!fullDataset || !lastStation) return;
    const isF = document.getElementById('unitToggle').checked;
    const isDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const tempUnit = isF ? '°F' : '°C';
    const precipUnit = isF ? 'in' : 'mm';
    const convert = (v) => v == null ? null : (isF ? v * 9/5 + 32 : v);
    const convertPrecip = (v) => {
        if (v == null) return null;
        const mm = v / 10;
        return isF ? mm * 0.0393701 : mm;
    };

    let rangeS = currentRange.start === 0 ? 1900 : currentRange.start;
    let rangeE = currentRange.end >= 9000 ? currYear - 1 : currentRange.end;

    const monthLabels = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    const avgMaxByMonth = [], avgMinByMonth = [], avgPrecipByMonth = [];

    for (let m = 1; m <= 12; m++) {
        const rows = fullDataset.filter(d => {
            const p = d.DATE.split('-');
            return parseInt(p[1]) === m && parseInt(p[0]) >= rangeS && parseInt(p[0]) <= rangeE;
        });
        const yearMap = {};
        rows.forEach(r => {
            const y = parseInt(r.DATE.split('-')[0]);
            if (!yearMap[y]) yearMap[y] = { tmax: [], tmin: [], prcp: 0 };
            if (r.TMAX != null) yearMap[y].tmax.push(convert(r.TMAX / 10));
            if (r.TMIN != null) yearMap[y].tmin.push(convert(r.TMIN / 10));
            if (r.PRCP != null) yearMap[y].prcp += convertPrecip(r.PRCP) ?? 0;
        });
        const years = Object.values(yearMap);
        const avg = arr => arr.length ? arr.reduce((a,b) => a+b, 0) / arr.length : null;
        avgMaxByMonth.push(avg(years.map(y => avg(y.tmax)).filter(v => v !== null)));
        avgMinByMonth.push(avg(years.map(y => avg(y.tmin)).filter(v => v !== null)));
        avgPrecipByMonth.push(avg(years.map(y => y.prcp)));
    }

    const traces = [
        {
            x: monthLabels, y: avgPrecipByMonth,
            type: 'bar',
            name: 'Avg Monthly Precip',
            marker: { color: 'rgba(9,132,227,0.25)', line: { width: 0 } },
            yaxis: 'y',
            hovertemplate: '%{x}<br>Avg Precip: %{y:.2f}' + precipUnit + '<extra></extra>'
        },
        {
            x: monthLabels, y: avgMaxByMonth,
            type: 'scatter', mode: 'lines+markers',
            name: 'Avg Monthly Max Temp',
            line: { color: '#ff7675', width: 2.5 }, marker: { size: 6 },
            yaxis: 'y2',
            hovertemplate: '%{x}<br>Avg Max: %{y:.1f}' + tempUnit + '<extra></extra>'
        },
        {
            x: monthLabels, y: avgMinByMonth,
            type: 'scatter', mode: 'lines+markers',
            name: 'Avg Monthly Min Temp',
            line: { color: '#1e6fd9', width: 2.5 }, marker: { size: 6 },
            yaxis: 'y2',
            hovertemplate: '%{x}<br>Avg Min: %{y:.1f}' + tempUnit + '<extra></extra>'
        }
    ];

    const layout = {
        paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: 'rgba(0,0,0,0)',
        font: { color: isDark ? '#e0e0e0' : '#636e72', family: 'Inter, sans-serif', size: 11 },
        title: {
            text: `<b>Monthly Climate Normals (${rangeText})</b><br>${lastStation.name}, ${lastStation.state}`,
            x: 0.5, xanchor: 'center'
        },
        xaxis: { gridcolor: isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.05)', automargin: true },
        yaxis: {
            title: precipUnit,
            side: 'right',
            rangemode: 'nonnegative',
            gridcolor: 'transparent',
            zeroline: false,
            showgrid: false,
            automargin: true
        },
        yaxis2: {
            title: tempUnit,
            overlaying: 'y',
            side: 'left',
            zeroline: false,
            gridcolor: isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.05)',
            automargin: true
        },
        legend: { orientation: 'h', x: 0.5, xanchor: 'center', y: window.innerWidth < 600 ? -0.1 : -0.18, font: { size: 10 } },
        margin: { t: 70, b: 80, l: 65, r: 65 },
        bargap: 0.2
    };

    renderPlot('climatoDiv', traces, layout, { displayModeBar: false, responsive: true });
    // Force resize after layout settles to fix half-render on first load
    requestAnimationFrame(() => resizeChart('climatoDiv'));
  }

  function renderDailyClimatograph(rangeText, sYear) {
    if (!fullDataset || !lastStation) return;
    const isF = document.getElementById('unitToggle').checked;
    const isDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const tempUnit = isF ? '°F' : '°C';
    const precipUnit = isF ? 'in' : 'mm';
    const convert = (v) => v == null ? null : (isF ? v * 9/5 + 32 : v);
    const convertPrecip = (v) => {
        if (v == null) return null;
        const mm = v / 10;
        return isF ? mm * 0.0393701 : mm;
    };

    let rangeS = currentRange.start === 0 ? 1900 : currentRange.start;
    let rangeE = currentRange.end >= 9000 ? currYear - 1 : currentRange.end;

    // Ordered list of calendar dates for one reference leap year, so Feb 29 lines up in the right spot
    const refYear = 2024;
    const dates = [];
    for (let i = 0; i < 366; i++) {
        const d = new Date(refYear, 0, 1 + i);
        if (d.getFullYear() !== refYear) break;
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        const dd = String(d.getDate()).padStart(2, '0');
        dates.push(`${refYear}-${mm}-${dd}`);
    }

    // Aggregate tmax/tmin/prcp by calendar day (MM-DD) across years in the selected normals period
    const dayMap = {};
    dates.forEach(iso => { dayMap[iso.slice(5)] = { tmax: [], tmin: [], prcp: [] }; });

    fullDataset.forEach(d => {
        if (!d.DATE) return;
        const p = d.DATE.split('-');
        const y = parseInt(p[0]);
        if (y < rangeS || y > rangeE) return;
        const md = `${p[1]}-${p[2]}`;
        if (!dayMap[md]) return;
        if (d.TMAX != null) dayMap[md].tmax.push(convert(d.TMAX / 10));
        if (d.TMIN != null) dayMap[md].tmin.push(convert(d.TMIN / 10));
        if (d.PRCP != null) dayMap[md].prcp.push(convertPrecip(d.PRCP));
    });

    const avg = arr => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;

    const avgMaxByDay = dates.map(iso => avg(dayMap[iso.slice(5)].tmax));
    const avgMinByDay = dates.map(iso => avg(dayMap[iso.slice(5)].tmin));
    const avgPrecipByDay = dates.map(iso => avg(dayMap[iso.slice(5)].prcp));

    // Cumulative precipitation across the year, built from the daily normal averages —
    // reaches the average annual total by December 31
    let running = 0;
    const cumulativePrecip = avgPrecipByDay.map(v => {
        running += (v ?? 0);
        return parseFloat(running.toFixed(2));
    });

    // Actual data for the selected year — mapped onto the same MM-DD reference dates so it overlays
    // the normals correctly. For a past, complete year this spans Jan 1 - Dec 31; for the current,
    // still-in-progress year it naturally stops at the latest recorded date (year-to-date).
    const yearTmaxByMD = {}, yearTminByMD = {}, yearPrcpByMD = {};
    let latestYearMD = null;
    fullDataset.forEach(d => {
        if (!d.DATE) return;
        const p = d.DATE.split('-');
        if (parseInt(p[0]) !== sYear) return;
        const md = `${p[1]}-${p[2]}`;
        if (!latestYearMD || md > latestYearMD) latestYearMD = md;
        if (d.TMAX != null) yearTmaxByMD[md] = convert(d.TMAX / 10);
        if (d.TMIN != null) yearTminByMD[md] = convert(d.TMIN / 10);
        if (d.PRCP != null) yearPrcpByMD[md] = convertPrecip(d.PRCP);
    });

    const actualMaxByDay = dates.map(iso => {
        const md = iso.slice(5);
        return md in yearTmaxByMD ? yearTmaxByMD[md] : null;
    });
    const actualMinByDay = dates.map(iso => {
        const md = iso.slice(5);
        return md in yearTminByMD ? yearTminByMD[md] : null;
    });

    // Actual cumulative precip for the selected year, treating missing daily readings as 0 so a gap
    // doesn't break the running total, but stopping once we're past the last recorded date of the year
    let actualRunning = 0;
    const actualCumulativePrecip = dates.map(iso => {
        const md = iso.slice(5);
        if (!latestYearMD || md > latestYearMD) return null;
        actualRunning += (yearPrcpByMD[md] || 0);
        return parseFloat(actualRunning.toFixed(2));
    });

    const traces = [
        {
            x: dates, y: cumulativePrecip,
            type: 'bar',
            name: 'Avg Cumulative Precip',
            marker: { color: 'rgba(9,132,227,0.25)', line: { width: 0 } },
            yaxis: 'y',
            hovertemplate: '%{x|%b %d}<br>Cumulative Precip: %{y:.2f}' + precipUnit + '<extra></extra>'
        },
        {
            x: dates, y: actualCumulativePrecip,
            type: 'scatter', mode: 'lines',
            name: `${sYear} Precip`,
            line: { color: isDark ? '#ffffff' : '#08306b', width: 2.5 },
            yaxis: 'y',
            connectgaps: true,
            hovertemplate: '%{x|%b %d}<br>' + sYear + ' Cumulative Precip: %{y:.2f}' + precipUnit + '<extra></extra>'
        },
        {
            x: dates, y: avgMaxByDay,
            type: 'scatter', mode: 'lines',
            name: 'Avg Max Temp',
            line: { color: '#ff7675', width: 2 },
            yaxis: 'y2',
            connectgaps: true,
            hovertemplate: '%{x|%b %d}<br>Avg Max: %{y:.1f}' + tempUnit + '<extra></extra>'
        },
        {
            x: dates, y: avgMinByDay,
            type: 'scatter', mode: 'lines',
            name: 'Avg Min Temp',
            line: { color: isDark ? '#5e9ad6' : '#74b9ff', width: 2 },
            yaxis: 'y2',
            connectgaps: true,
            hovertemplate: '%{x|%b %d}<br>Avg Min: %{y:.1f}' + tempUnit + '<extra></extra>'
        },
        {
            x: dates, y: actualMaxByDay,
            type: 'scatter', mode: 'lines',
            name: `${sYear} Max Temp`,
            line: { color: isDark ? '#ff2d2d' : '#8b0000', width: 1.6 },
            yaxis: 'y2',
            connectgaps: true,
            hovertemplate: '%{x|%b %d}<br>' + sYear + ' Max: %{y:.1f}' + tempUnit + '<extra></extra>'
        },
        {
            x: dates, y: actualMinByDay,
            type: 'scatter', mode: 'lines',
            name: `${sYear} Min Temp`,
            line: { color: isDark ? '#4da3ff' : '#0b5ed7', width: 1.6 },
            yaxis: 'y2',
            connectgaps: true,
            hovertemplate: '%{x|%b %d}<br>' + sYear + ' Min: %{y:.1f}' + tempUnit + '<extra></extra>'
        }
    ];

    const layout = {
        paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: 'rgba(0,0,0,0)',
        font: { color: isDark ? '#e0e0e0' : '#636e72', family: 'Inter, sans-serif', size: 11 },
        title: {
            text: `<b>Daily Climate Normals vs ${sYear}</b><br>${lastStation.name}, ${lastStation.state} (${rangeText})`,
            x: 0.5, xanchor: 'center'
        },
        xaxis: {
            gridcolor: isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.05)',
            tickformat: '%b',
            dtick: 'M1',
            automargin: true
        },
        yaxis: {
            title: precipUnit,
            side: 'right',
            rangemode: 'nonnegative',
            gridcolor: 'transparent',
            zeroline: false,
            showgrid: false,
            automargin: true
        },
        yaxis2: {
            title: tempUnit,
            overlaying: 'y',
            side: 'left',
            zeroline: false,
            gridcolor: isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.05)',
            automargin: true
        },
        legend: { orientation: 'h', x: 0.5, xanchor: 'center', y: window.innerWidth < 600 ? -0.1 : -0.24, font: { size: 9.5 } },
        margin: { t: 70, b: 100, l: 65, r: 65 },
        bargap: 0
    };

    renderPlot('dailyClimatoDiv', traces, layout, { displayModeBar: false, responsive: true });
    // Force resize after layout settles to fix half-render on first load
    requestAnimationFrame(() => resizeChart('dailyClimatoDiv'));
  }


  // Expand / collapse all card groups within a tab
  document.querySelectorAll('.group-controls button').forEach(function (b) {
    b.addEventListener('click', function () {
      var open = b.getAttribute('data-expand') === '1';
      b.closest('.tab-content').querySelectorAll('details.card-group').forEach(function (d) { d.open = open; });
    });
  });

  // Station bar: gets a soft background and shadow once it is pinned to the top of the screen
  (function () {
    const bar = document.getElementById('stationHeader'), sentinel = document.getElementById('stationSentinel');
    if (!bar || !sentinel || !('IntersectionObserver' in window)) return;
    new IntersectionObserver(function (entries) {
      bar.classList.toggle('stuck', !entries[0].isIntersecting);
    }, { threshold: 0 }).observe(sentinel);
  })();
});
