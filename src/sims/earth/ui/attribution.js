/**
 * The strip that names the providers of what is on screen, and the list of all sources with their licences.
 *
 * The licences require the names to be visible. The list below always works; once the baked products are there their
 * `<kind>.meta.json` files add the exact products and dates when the list is opened.
 */
import { t, bindText, bindAttr, onLanguageChange } from '../../../lib/i18n.js';
import { el } from '../../../lib/ui.js';
import { DATA_URL } from '../data/sources.js';

const KEYS = 'sims.earth';
const PRODUCTS = ['height', 'class', 'ortho', 'buildings', 'trees', 'roads', 'water', 'props', 'landmarks'];

/**
 * `short` puts a source on the strip (those whose licence asks to be named); `use` names the text under sims.earth.sources
 * that says what a source is used for; `area` limits it to one of the areas.
 */
export const SOURCES = Object.freeze([
  { id: 'nrw', area: 'luebbecke', short: 'Geobasis NRW', name: 'Geobasis NRW: DGM1, DOM1, DOP10, LoD2, ALKIS', licence: 'dl-de/zero-2.0, dl-de/by-2.0', credit: '© Geobasis NRW, Land NRW, Wald und Holz NRW, Landwirtschaftskammer NRW (2022–2026)', href: 'https://www.bezreg-koeln.nrw.de/geobasis-nrw' },
  { id: 'denmark', area: 'fanoe', short: 'Klimadatastyrelsen', name: 'Danmarks Højdemodel, GeoDanmark, BBR', licence: 'CC BY 4.0', credit: '© Klimadatastyrelsen, GeoDanmark, Bygnings- og Boligregistret (BBR), Danmarks Miljøportal', href: 'https://dataforsyningen.dk' },
  { id: 'osm', short: 'OpenStreetMap contributors', name: 'OpenStreetMap', licence: 'ODbL 1.0', credit: '© OpenStreetMap contributors', href: 'https://www.openstreetmap.org/copyright' },
  { id: 'sentinel', short: 'EOX Sentinel-2 cloudless', name: 'Sentinel-2 cloudless 2025', licence: 'CC BY-NC-SA 4.0', credit: 'EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2025)', href: 'https://cloudless.eox.at' },
  { id: 'mapterhorn', short: 'Mapterhorn', name: 'Mapterhorn', licence: 'CC BY 4.0 …', credit: '© Mapterhorn; Copernicus DEM GLO-30: © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018 provided under COPERNICUS by the European Union and ESA; all rights reserved', href: 'https://mapterhorn.com/attribution' },
  { id: 'emodnet', area: 'fanoe', short: 'EMODnet', name: 'EMODnet Bathymetry', licence: 'CC BY 4.0', credit: 'EMODnet Bathymetry Consortium', href: 'https://emodnet.ec.europa.eu/en/bathymetry' },
  { id: 'gebco', name: 'GEBCO_2026 Grid', licence: 'public domain', credit: 'GEBCO Compilation Group (2026), doi:10.5285/4f68d5c7-45eb-f999-e063-7086abc036fa', href: 'https://www.gebco.net' },
  { id: 'nasa', name: 'Blue Marble, Black Marble, Moon Kit, Deep Star Maps', licence: 'public domain', credit: 'NASA Earth Observatory, NASA Scientific Visualization Studio, NASA EOSDIS GIBS; Gaia DR2: ESA/Gaia/DPAC; ESA Ocean Colour CCI v6.0; NOAA/NSIDC Sea Ice Index', href: 'https://science.nasa.gov/earth/earth-observatory/' },
  { id: 'weather', short: 'Open-Meteo', name: 'Open-Meteo', licence: 'CC BY 4.0', credit: 'Weather data by Open-Meteo.com (DWD, ECMWF, NOAA …; ERA5: Copernicus Climate Change Service)', href: 'https://open-meteo.com/en/licence' },
  { id: 'satellite', short: 'EUMETSAT', name: 'Meteosat', licence: 'EUMETSAT data policy', credit: 'Contains modified EUMETSAT Meteosat data', href: 'https://view.eumetsat.int/' },
  { id: 'dmi', area: 'fanoe', short: 'DMI', name: 'DMI: Esbjerg, Nordby', licence: 'CC BY 4.0', credit: 'Danmarks Meteorologiske Institut (DMI)', href: 'https://opendatadocs.dmi.govcloud.dk/' },
  { id: 'materials', name: 'ambientCG, Poly Haven', licence: 'CC0 1.0', credit: 'ambientCG.com, polyhaven.com', href: 'https://polyhaven.com' },
  // (cut-outs of these photos are the windows, doors, old bricks and reed roofs; the files are listed in materials.json and in the README)
  { id: 'photos', name: 'Wikimedia Commons: Fanø', licence: 'CC BY-SA 4.0', credit: 'Ragnar1904, PHE77, Thomas Dahlstrøm Nielsen, Mojnsen (cropped, straightened, evened out)', href: 'https://commons.wikimedia.org/wiki/Category:Fan%C3%B8' },
  { id: 'astronomy', name: 'Astronomy Engine', licence: 'MIT', credit: 'Don Cross', href: 'https://github.com/cosinekitty/astronomy' },
]);

const inArea = (area) => (s) => !s.area || s.area === area;

export function createAttribution(container) {
  let area = null;
  let localSurvey = null;
  const strip = el('div', 'lp-earth-credit');
  const text = el('span', 'lp-earth-credit__text');
  const more = bindText(el('button', 'lp-earth-credit__more', { type: 'button', 'aria-expanded': 'false', 'aria-haspopup': 'dialog' }), `${KEYS}.sources.open`);
  strip.append(text, more);
  const dialog = el('section', 'lp-earth-sources', { role: 'dialog', hidden: true });
  bindAttr(dialog, { 'aria-label': `${KEYS}.sources.title` });
  const head = el('div', 'lp-earth-sources__head');
  const close = el('button', 'lp-panel__action', { type: 'button' });
  close.textContent = '✕';
  bindAttr(close, { 'aria-label': `${KEYS}.sources.close`, title: `${KEYS}.sources.close` });
  head.append(bindText(el('h2', 'lp-earth-sources__title'), `${KEYS}.sources.title`), close);
  const list = el('ul', 'lp-earth-sources__list');
  const products = el('ul', 'lp-earth-sources__list lp-earth-sources__list--products');
  const productsTitle = bindText(el('h3', 'lp-section__title', { hidden: true }), `${KEYS}.sources.products`);
  dialog.append(head, list, productsTitle, products);
  container.append(strip, dialog);

  function render() {
    if (!area) return;
    text.textContent = `© ${SOURCES.filter((s) => s.short && inArea(area)(s)).map((s) => s.short).join(' · ')}`;
    list.replaceChildren(...SOURCES.filter(inArea(area)).map((s) => {
      const item = el('li');
      const link = el('a', null, { href: s.href, target: '_blank', rel: 'noopener noreferrer' });
      link.textContent = s.name;
      const use = el('span', 'lp-earth-sources__use');
      use.textContent = ` – ${t(`${KEYS}.sources.use.${s.id}`)}`;
      const credit = el('span', 'lp-earth-sources__meta');
      credit.textContent = `${s.credit} · ${t(`${KEYS}.sources.licence`)}: ${s.licence}`;
      item.append(link, use, credit);
      return item;
    }));
    if (localSurvey) {
      const item = el('li');
      item.textContent = `© ${localSurvey}`;
      list.append(item);
    }
  }
  const unsubscribe = onLanguageChange(render);

  const loaded = new Map();
  async function loadProducts() {
    const wanted = area;
    if (!loaded.has(wanted)) {
      loaded.set(wanted, Promise.all(PRODUCTS.map(async (kind) => {
        try {
          const res = await fetch(`${DATA_URL}${wanted}/${kind}.meta.json`);
          return res.ok && (res.headers.get('content-type') ?? '').includes('json') ? { kind, ...(await res.json()) } : null;
        } catch {
          return null;
        }
      })));
    }
    const found = (await loaded.get(wanted)).filter((p) => p?.sources?.length);
    if (wanted !== area) return;
    productsTitle.hidden = !found.length;
    products.replaceChildren(...found.map((p) => {
      const item = el('li');
      const name = bindText(el('strong'), `${KEYS}.sources.kinds.${p.kind}`);
      const meta = el('span', 'lp-earth-sources__meta');
      meta.textContent = p.sources.map((s) => [s.name, s.attribution, s.licence, s.date].filter(Boolean).join(', ')).join(' · ');
      item.append(name, meta);
      return item;
    }));
  }

  function toggle(open) {
    dialog.hidden = !open;
    more.setAttribute('aria-expanded', String(open));
    if (open) {
      loadProducts();
      close.focus({ preventScroll: true });
    }
  }
  more.addEventListener('click', () => toggle(dialog.hidden));
  close.addEventListener('click', () => { toggle(false); more.focus({ preventScroll: true }); });
  dialog.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); toggle(false); more.focus({ preventScroll: true }); } });

  return {
    setArea(next, survey = null) {
      area = next;
      localSurvey = survey;
      render();
      if (!dialog.hidden) loadProducts();
    },
    dispose() {
      unsubscribe();
      strip.remove();
      dialog.remove();
    },
  };
}
