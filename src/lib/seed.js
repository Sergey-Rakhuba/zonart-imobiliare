import crypto from 'node:crypto';
import sharp from 'sharp';
import { tx } from '../db.js';
import { audit } from './audit.js';
import { hashPassword } from './passwords.js';
import { listingArt } from './seed-art.js';

// На боевом сервере известный всем демо-пароль недопустим: если SEED_AGENT_PASSWORD не задан,
// генерируется случайный и один раз печатается в лог при создании агентов.
const PROD_RANDOM_PASSWORD = process.env.NODE_ENV === 'production' && !process.env.SEED_AGENT_PASSWORD;
export const DEMO_AGENT = {
  email: process.env.SEED_AGENT_EMAIL || 'agent@zonart.md',
  password: process.env.SEED_AGENT_PASSWORD || (PROD_RANDOM_PASSWORD ? `Z${crypto.randomBytes(9).toString('base64url')}7` : 'Agent2026!'),
  full_name: 'Elena Rusu',
  phone: '69000001',
};

/** Все демо-агенты. Первый — тот, под которым входят в демо-кабинет; остальные с тем же паролем. */
export const DEMO_AGENTS = [
  DEMO_AGENT,
  { email: 'andrei@zonart.md', password: DEMO_AGENT.password, full_name: 'Andrei Cojocaru', phone: '69000002' },
  { email: 'mihaela@zonart.md', password: DEMO_AGENT.password, full_name: 'Mihaela Rotari', phone: '69000003' },
];

/** Кому из DEMO_AGENTS принадлежит объект с тем же индексом в DEMO_LISTINGS (последний, самый новый, — у первого агента). */
export const DEMO_OWNERS = [0, 2, 1, 0, 1, 1, 2, 2, 0];

const L = (deal, type, isNew, district, address, rooms, area, floor, floors, price, lat, lng, t, d, priv) => ({
  deal, type, is_new_build: isNew, district, address, rooms, area, floor, floors_total: floors, price, lat, lng,
  title_ro: t[0], title_ru: t[1], title_en: t[2], description_ro: d[0], description_ru: d[1], description_en: d[2],
  cadastral_number: priv[0], owner_contact: priv[1], commission: priv[2], notes: priv[3],
});

export const DEMO_LISTINGS = [
  L('sale', 'apartment', false, 'Centru', 'str. Ștefan cel Mare și Sfânt 128', 2, 78, 5, 9, 115000, 47.0245, 28.8322,
    ['Apartament cu 2 camere în centrul istoric', 'Двухкомнатная квартира в историческом центре', '2-room apartment in the historic centre'],
    ['Apartament luminos cu reparație euro, tavane înalte și vedere spre bulevard. La 5 minute de Parcul Catedralei.',
      'Светлая квартира с евроремонтом, высокими потолками и видом на бульвар. 5 минут до Соборного парка.',
      'Bright apartment with a modern renovation, high ceilings and boulevard views. 5 minutes from Cathedral Park.'],
    ['0100118.045.01.012', 'Ion Popescu, +373 69 111 222', '2%', 'Proprietarul acceptă negocieri până la 110 000 €']),
  L('sale', 'apartment', true, 'Botanica', 'bd. Dacia 47/2', 3, 96, 8, 16, 98500, 46.9890, 28.8570,
    ['Apartament nou cu 3 camere, bloc dat în exploatare', 'Новостройка: 3 комнаты, дом сдан', 'New build: 3 rooms, building completed'],
    ['Bloc nou cu parcare subterană, variantă albă, două balcoane.', 'Новый дом с подземным паркингом, белый вариант, два балкона.', 'New block with underground parking, white-box finish, two balconies.'],
    ['0100215.112.07.088', 'SRL "Dacia Residence", +373 22 555 010', '1,5%', 'Dezvoltatorul oferă rate 24 de luni']),
  L('sale', 'house', false, 'Durlești', 'str. Cartușa 12', 5, 210, null, 2, 245000, 47.0230, 28.7700,
    ['Casă cu 2 niveluri și teren de 6 ari', 'Двухэтажный дом с участком 6 соток', 'Two-storey house with a 600 m² plot'],
    ['Casă din cărămidă, încălzire autonomă, garaj, livadă. Zonă liniștită aproape de pădure.', 'Кирпичный дом, автономное отопление, гараж, сад. Тихий район у леса.', 'Brick house, independent heating, garage, orchard. Quiet area near the forest.'],
    ['0131208.301.00.005', 'Familia Ceban, +373 79 333 444', '3%', 'Cheile la vecin, apel cu o zi înainte']),
  L('rent', 'apartment', false, 'Centru', 'str. Mihai Eminescu 50', 1, 45, 3, 5, 450, 47.0262, 28.8365,
    ['Garsonieră mobilată de închiriat în centru', 'Аренда: меблированная однокомнатная в центре', 'For rent: furnished 1-room flat in the centre'],
    ['Complet mobilată și utilată, aer condiționat, internet. Contract minim 6 luni.', 'Полностью меблирована, кондиционер, интернет. Договор от 6 месяцев.', 'Fully furnished and equipped, air conditioning, internet. Minimum 6-month lease.'],
    ['', 'Victoria Lungu, +373 68 222 111', '50% din prima chirie', 'Fără animale']),
  L('rent', 'commercial', false, 'Rîșcani', 'str. Kiev 7', null, 120, 1, 4, 1800, 47.0450, 28.8580,
    ['Oficiu de 120 m² la parter cu vitrine', 'Офис 120 м² на первом этаже с витринами', '120 m² ground-floor office with shop windows'],
    ['Intrare separată, flux mare de pietoni, 3 locuri de parcare.', 'Отдельный вход, большой пешеходный поток, 3 парковочных места.', 'Separate entrance, heavy foot traffic, 3 parking spaces.'],
    ['0100403.020.01.001', 'SRL "Kiev Invest", +373 22 777 900', '1 chirie lunară', '']),
  L('sale', 'land', false, 'Stăuceni', 'str. Viilor', null, 1000, null, null, 35000, 47.0890, 28.8680,
    ['Teren pentru construcție de 10 ari', 'Участок под строительство 10 соток', '1,000 m² building plot'],
    ['Teren intravilan, acces la gaz și lumină, drum asfaltat.', 'Участок в черте населённого пункта, газ и свет рядом, асфальтированная дорога.', 'Plot within the village limits, gas and power nearby, paved road.'],
    ['0122102.540.00.311', 'Gheorghe Rotaru, +373 69 909 808', '3%', 'Act de proprietate în regulă']),
  L('sale', 'apartment', true, 'Telecentru', 'str. Pietrarilor 6', 1, 42, 4, 12, 62000, 47.0000, 28.8170,
    ['Apartament cu 1 cameră într-un complex nou', 'Однокомнатная квартира в новом комплексе', '1-room apartment in a new residential complex'],
    ['Complex cu teren de joacă, termen de dare în exploatare — 2027.', 'Комплекс с детской площадкой, сдача — 2027 год.', 'Complex with a playground, completion in 2027.'],
    ['', 'SRL "Telecentru Park", +373 22 401 401', '2%', 'Rezervare cu avans 2000 €']),
  L('rent', 'house', false, 'Buiucani', 'str. Alba Iulia 120', 4, 160, null, 2, 1200, 47.0350, 28.7880,
    ['Casă de închiriat cu curte și saună', 'Аренда дома с двором и сауной', 'House for rent with a yard and sauna'],
    ['Mobilată, 3 dormitoare, curte închisă, saună, loc pentru 2 mașini.', 'Меблирован, 3 спальни, закрытый двор, сауна, место для 2 машин.', 'Furnished, 3 bedrooms, enclosed yard, sauna, parking for 2 cars.'],
    ['0100509.077.03.002', 'Andrei Moraru, +373 79 456 456', '50% din prima chirie', 'Proprietarul locuiește în străinătate']),
  L('sale', 'commercial', false, 'Ciocana', 'bd. Mircea cel Bătrân 15', null, 95, 1, 9, 185000, 47.0400, 28.8920,
    ['Spațiu comercial cu chiriaș existent', 'Коммерческое помещение с действующим арендатором', 'Retail space with a sitting tenant'],
    ['Venit stabil din chirie, randament ~8% pe an. Linia roșie a bulevardului.', 'Стабильный доход от аренды, доходность около 8% в год. Первая линия бульвара.', 'Steady rental income, ~8% yield per year. Front line of the boulevard.'],
    ['0100601.019.01.044', 'SRL "Ciocana Retail", +373 22 600 600', '2,5%', 'Contract de chirie până în 2029']),
];

export const DEMO_SLIDES = [
  ['arc', ['Arcul de Triumf. Inima Chișinăului', 'Триумфальная арка. Сердце Кишинёва', 'The Triumphal Arch. Heart of Chișinău'],
    ['Apartamente premium în centrul capitalei', 'Премиальные квартиры в центре столицы', 'Premium apartments in the capital centre'],
    ['Vezi ofertele', 'Смотреть предложения', 'View listings'], '/catalog.html?deal=sale&type=apartment'],
  ['cathedral', ['Catedrala Nașterii Domnului', 'Кафедральный собор Рождества Христова', 'Cathedral of Christ\'s Nativity'],
    ['Locuințe lângă parcuri și monumente istorice', 'Жильё рядом с парками и памятниками истории', 'Homes near parks and historic landmarks'],
    ['Alege locuința', 'Выбрать жильё', 'Find a home'], '/catalog.html?deal=sale'],
  ['soroca', ['Cetatea Soroca', 'Сорокская крепость', 'Soroca Fortress'],
    ['Investiții sigure, solide ca piatra', 'Надёжные вложения, крепкие как камень', 'Investments as solid as stone'],
    ['Imobil comercial', 'Коммерческая недвижимость', 'Commercial property'], '/catalog.html?type=commercial'],
  ['orhei', ['Orheiul Vechi', 'Старый Орхей', 'Old Orhei'],
    ['Case și terenuri în cele mai pitorești locuri', 'Дома и участки в самых живописных местах', 'Houses and land in the most scenic places'],
    ['Case și terenuri', 'Дома и участки', 'Houses & land'], '/catalog.html?type=house'],
  ['skyline', ['Chișinăul modern', 'Современный Кишинёв', 'Modern Chișinău'],
    ['Novostroiki de la dezvoltatori verificați', 'Новостройки от проверенных застройщиков', 'New builds from trusted developers'],
    ['Construcții noi', 'Новостройки', 'New builds'], '/catalog.html?new=1'],
  ['vineyard', ['Podgoriile Moldovei', 'Виноградники Молдовы', 'Moldovan vineyards'],
    ['Chirie pe termen lung, fără griji', 'Долгосрочная аренда без забот', 'Long-term rentals, worry-free'],
    ['Chirie', 'Аренда', 'Rent'], '/catalog.html?deal=rent'],
];

export const DEMO_TEXTS = {
  contact_phone: ['+373 22 000 000', '+373 22 000 000', '+373 22 000 000'],
  contact_email: ['office@zonart.md', 'office@zonart.md', 'office@zonart.md'],
  contact_address: ['Chișinău, bd. Ștefan cel Mare și Sfânt 1', 'Кишинёв, бул. Штефан чел Маре 1', 'Chișinău, 1 Ștefan cel Mare Blvd.'],
  contact_hours: ['Luni–Vineri 9:00–19:00, Sâmbătă 10:00–15:00', 'Пн–Пт 9:00–19:00, Сб 10:00–15:00', 'Mon–Fri 9:00–19:00, Sat 10:00–15:00'],
  home_intro_title: ['Imobiliare premium în Moldova', 'Премиальная недвижимость в Молдове', 'Premium real estate in Moldova'],
  home_intro_body: [
    'ZONART IMOBILIARE este o agenție din Chișinău care însoțește fiecare tranzacție de la prima vizionare până la semnarea contractului.',
    'ZONART IMOBILIARE — агентство из Кишинёва. Мы ведём каждую сделку от первого показа до подписания договора.',
    'ZONART IMOBILIARE is a Chișinău agency that guides every deal from the first viewing to the signed contract.'],
  page_about: [
    '## Despre noi\n\nZONART IMOBILIARE lucrează pe piața imobiliară din Moldova cu accent pe obiecte premium și servicii transparente.\n\n## Valorile noastre\n\nOnestitate, confidențialitate și verificarea juridică a fiecărui obiect.',
    '## О нас\n\nZONART IMOBILIARE работает на рынке недвижимости Молдовы. Мы специализируемся на премиальных объектах и прозрачном сервисе.\n\n## Наши ценности\n\nЧестность, конфиденциальность и юридическая проверка каждого объекта.',
    '## About us\n\nZONART IMOBILIARE works on the Moldovan real estate market with a focus on premium properties and transparent service.\n\n## Our values\n\nHonesty, confidentiality and legal due diligence for every property.'],
  page_services: [
    '## Servicii\n\n- Vânzare și cumpărare de locuințe\n- Chirie pe termen lung\n- Evaluarea proprietății\n- Verificare juridică și însoțirea tranzacției\n- Fotografie și prezentare profesională a obiectului',
    '## Услуги\n\n- Продажа и покупка жилья\n- Долгосрочная аренда\n- Оценка недвижимости\n- Юридическая проверка и сопровождение сделки\n- Профессиональная съёмка и презентация объекта',
    '## Services\n\n- Buying and selling homes\n- Long-term rentals\n- Property valuation\n- Legal checks and deal support\n- Professional photography and property presentation'],
  page_mortgage: [
    '## Ipotecă\n\nVă ajutăm să alegeți programul de creditare potrivit și să pregătiți documentele. Calculatorul de pe această pagină arată rata lunară estimativă.',
    '## Ипотека\n\nПоможем выбрать подходящую программу кредитования и подготовить документы. Калькулятор на этой странице покажет примерный ежемесячный платёж.',
    '## Mortgage\n\nWe help you choose a suitable loan programme and prepare the documents. The calculator on this page shows an estimated monthly payment.'],
  page_blog: [
    '## Cum să verificați un apartament înainte de cumpărare\n\nCereți extrasul din Registrul bunurilor imobile, verificați grevările și asigurați-vă că vânzătorul este proprietarul.\n\n## Construcție nouă sau piața secundară?\n\nConstrucția nouă oferă planificare modernă, iar piața secundară — o infrastructură formată.',
    '## Как проверить квартиру перед покупкой\n\nЗапросите выписку из Реестра недвижимого имущества, проверьте обременения и убедитесь, что продавец — собственник.\n\n## Новостройка или вторичный рынок?\n\nНовостройка — это современная планировка, вторичка — сложившаяся инфраструктура.',
    '## How to check an apartment before buying\n\nRequest an extract from the Real Estate Register, check for encumbrances and make sure the seller is the owner.\n\n## New build or resale?\n\nNew builds offer modern layouts; resale offers established infrastructure.'],
};

async function photo(type, seed, variant) {
  const svg = Buffer.from(listingArt(type, seed, variant));
  const base = sharp(svg, { density: 72 });
  const data = await base.clone().webp({ quality: 80 }).toBuffer();
  const thumb = await base.clone().resize(640, 480, { fit: 'cover' }).webp({ quality: 72 }).toBuffer();
  return { data, thumb, width: 1200, height: 800 };
}

/** Заполняет БД демо-данными. Повторный запуск ничего не дублирует. */
export async function seed({ log = console.log } = {}) {
  const sys = { actor_id: null, actor_role: 'system', ip: '' };
  const hash = await hashPassword(DEMO_AGENT.password);
  const photos = [];
  for (const [i, l] of DEMO_LISTINGS.entries()) {
    photos.push(await Promise.all([0, 1, 2].map((v) => photo(l.type, i + 1, v))));
  }

  return tx(async (db) => {
    const agentIds = [];
    for (const a of DEMO_AGENTS) {
      const ex = await db.query('SELECT id FROM users WHERE lower(email)=lower($1)', [a.email]);
      if (ex.rowCount) {
        agentIds.push(ex.rows[0].id);
        log(`[seed] демо-агент уже есть: ${a.email}`);
        continue;
      }
      const { rows } = await db.query(
        `INSERT INTO users (email, full_name, password_hash, role, phone_code, phone) VALUES ($1,$2,$3,'agent','+373',$4) RETURNING id`,
        [a.email, a.full_name, hash, a.phone]);
      agentIds.push(rows[0].id);
      await audit(db, null, { actor: sys, action: 'CREATE', entity: 'user', entityId: rows[0].id, field: 'role', newValue: 'agent (seed)' });
      log(`[seed] создан демо-агент ${a.email}${PROD_RANDOM_PASSWORD ? ` — пароль: ${a.password} (сохраните его; ненужных демо-агентов можно заблокировать в админке)` : ''}`);
    }
    const agentId = agentIds[0];

    // Объекты добавляются, только если у демо-агентов ещё нет ни одного — повторный запуск ничего не дублирует
    const count = (await db.query('SELECT count(*)::int AS n FROM listings WHERE agent_id = ANY($1)', [agentIds])).rows[0].n;
    if (count === 0) {
      for (const [i, l] of DEMO_LISTINGS.entries()) {
        const keys = Object.keys(l);
        const { rows } = await db.query(
          `INSERT INTO listings (agent_id, status, ${keys.join(',')}) VALUES ($1, 'published', ${keys.map((_, k) => `$${k + 2}`).join(',')}) RETURNING id`,
          [agentIds[DEMO_OWNERS[i]], ...keys.map((k) => l[k])]);
        for (const [s, p] of photos[i].entries()) {
          await db.query(`INSERT INTO listing_photos (listing_id, mime, data, thumb, width, height, sort) VALUES ($1,'image/webp',$2,$3,$4,$5,$6)`,
            [rows[0].id, p.data, p.thumb, p.width, p.height, s]);
        }
        await audit(db, null, { actor: sys, action: 'CREATE', entity: 'listing', entityId: rows[0].id, field: 'title_ru', newValue: l.title_ru });
      }
      log(`[seed] добавлено объектов: ${DEMO_LISTINGS.length}`);
    } else {
      log(`[seed] у демо-агентов уже есть объекты (${count}) — пропускаю`);
    }

    const slides = (await db.query('SELECT count(*)::int AS n FROM slides')).rows[0].n;
    if (slides === 0) {
      for (const [i, [scene, t, s, c, link]] of DEMO_SLIDES.entries()) {
        await db.query(
          `INSERT INTO slides (sort, scene, title_ro, title_ru, title_en, subtitle_ro, subtitle_ru, subtitle_en, cta_ro, cta_ru, cta_en, link)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, [i, scene, ...t, ...s, ...c, link]);
      }
      log(`[seed] добавлено слайдов: ${DEMO_SLIDES.length}`);
    }

    for (const [key, [ro, ru, en]] of Object.entries(DEMO_TEXTS)) {
      await db.query('INSERT INTO site_texts (key, ro, ru, en) VALUES ($1,$2,$3,$4) ON CONFLICT (key) DO NOTHING', [key, ro, ru, en]);
    }
    log('[seed] тексты сайта на месте');
    return { agentId };
  });
}
