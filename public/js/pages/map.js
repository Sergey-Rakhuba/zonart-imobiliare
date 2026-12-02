import { boot, api, t, loc, esc, $, money, onLangChange } from '../core.js';

const CHISINAU = [47.0105, 28.8638];
let map, layer, items = [];

function loadLeaflet() {
  return new Promise((resolve, reject) => {
    if (window.L) return resolve(window.L);
    const s = document.createElement('script');
    s.src = '/vendor/leaflet/leaflet.js';
    s.onload = () => resolve(window.L);
    s.onerror = reject;
    document.head.appendChild(s);
  });
}

function draw() {
  const L = window.L;
  layer?.remove();
  layer = L.layerGroup().addTo(map);
  const icon = L.divIcon({ className: '', html: '<div class="map-pin"></div>', iconSize: [26, 26], iconAnchor: [13, 26], popupAnchor: [0, -24] });
  const bounds = [];
  items.forEach((l) => {
    const popup = `<a class="map-pop" href="/listing.html?id=${l.id}">
      ${l.cover_id ? `<img src="/api/photos/${l.cover_id}?size=thumb" alt="">` : ''}
      <strong>${esc(money(l.price, l.currency))}${l.deal === 'rent' ? ` ${esc(t('card.month'))}` : ''}</strong>
      <span>${esc(loc(l, 'title'))}</span><span class="muted">${esc(l.district)} · ${esc(t(`deal.${l.deal}`))}</span></a>`;
    L.marker([l.lat, l.lng], { icon, title: loc(l, 'title') }).bindPopup(popup).addTo(layer);
    bounds.push([l.lat, l.lng]);
  });
  if (bounds.length) map.fitBounds(bounds, { padding: [40, 40], maxZoom: 14 });
}

await boot();
try {
  const L = await loadLeaflet();
  items = (await api('GET', '/api/listings/map')).items;
  map = L.map('map', { scrollWheelZoom: true }).setView(CHISINAU, 12);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  draw();
} catch {
  $('#map').innerHTML = `<div class="empty" style="height:100%;display:grid;place-items:center">${esc(t('map.offline'))}</div>`;
}
onLangChange(() => { if (map) draw(); });
