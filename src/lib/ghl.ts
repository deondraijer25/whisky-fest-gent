// src/lib/ghl.ts
// GoHighLevel API Client for Whisky Fest (Multi-Tenant / Multi-City Support)
import { TICKETS_GENT, type TicketItem } from '../data/ticketsGent';
import { EXHIBITORS_GENT, type ExhibitorItem } from '../data/standhoudersGent';

const GHL_API_BASE = 'https://services.leadconnectorhq.com';
const GHL_API_KEY = process.env.GHL_API_KEY || (typeof import.meta !== 'undefined' && import.meta.env?.GHL_API_KEY) || 'pit-150d6114-ac2c-4cf7-9d5c-ffc20499c790';
const GHL_LOCATION_ID = process.env.GHL_LOCATION_ID || (typeof import.meta !== 'undefined' && import.meta.env?.GHL_LOCATION_ID) || '1OZ9uxIBFoxwbheVC5iN';
const GHL_TICKETS_OBJECT_KEY = process.env.GHL_TICKETS_SCHEMA_ID || (typeof import.meta !== 'undefined' && import.meta.env?.GHL_TICKETS_SCHEMA_ID) || 'custom_objects.festival_tickets';
const GHL_STANDS_OBJECT_KEY = process.env.GHL_STANDS_SCHEMA_ID || (typeof import.meta !== 'undefined' && import.meta.env?.GHL_STANDS_SCHEMA_ID) || 'custom_objects.festival_standhouders';

const CACHE_TTL_MS = 5 * 1000;
interface CacheEntry<T> {
  data: T;
  timestamp: number;
}
const ticketsCache: Record<string, CacheEntry<TicketItem[]>> = {};
const standsCache: Record<string, CacheEntry<ExhibitorItem[]>> = {};

export function clearGhlCache(city?: string) {
  if (city) {
    delete ticketsCache[city];
    delete standsCache[city];
  } else {
    Object.keys(ticketsCache).forEach(k => delete ticketsCache[k]);
    Object.keys(standsCache).forEach(k => delete standsCache[k]);
  }
}

function parseGhlBoolean(val: any): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    const s = val.trim().toLowerCase();
    return s === 'ja' || s === 'true' || s === '1' || s === 'yes';
  }
  return Boolean(val);
}

const CATEGORY_ORDER: Record<string, number> = {
  entree: 1,
  botteling: 2,
  tram: 3,
  warehouse: 4,
  masterclass: 5,
  trail: 6,
  vatenmaken: 7
};

const DAY_ORDER: Record<string, number> = {
  vrijdag: 1,
  zaterdag: 2,
  zondag: 3,
  all: 4
};

function sortTickets(ticketsList: TicketItem[]): TicketItem[] {
  return ticketsList.sort((a, b) => {
    const catA = CATEGORY_ORDER[a.category] || 99;
    const catB = CATEGORY_ORDER[b.category] || 99;
    if (catA !== catB) return catA - catB;

    const dayA = DAY_ORDER[a.day] || 99;
    const dayB = DAY_ORDER[b.day] || 99;
    if (dayA !== dayB) return dayA - dayB;

    const timeA = a.time ? (a.time.match(/(\d{1,2}:\d{2})/) ? a.time.match(/(\d{1,2}:\d{2})/)![1] : a.time) : '';
    const timeB = b.time ? (b.time.match(/(\d{1,2}:\d{2})/) ? b.time.match(/(\d{1,2}:\d{2})/)![1] : b.time) : '';
    if (timeA && timeB && timeA !== timeB) return timeA.localeCompare(timeB);

    return a.title.localeCompare(b.title);
  });
}

function sortStandhouders(standsList: ExhibitorItem[]): ExhibitorItem[] {
  return standsList.sort((a, b) => {
    const numA = parseInt(a.id, 10);
    const numB = parseInt(b.id, 10);
    if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
    if (!isNaN(numA)) return -1;
    if (!isNaN(numB)) return 1;
    return a.id.localeCompare(b.id);
  });
}

export async function getTickets(city: string = 'gent'): Promise<TicketItem[]> {
  const normalizedCity = city.toLowerCase().replace('-', '_');
  const now = Date.now();
  const cached = ticketsCache[normalizedCity];

  if (cached && (now - cached.timestamp < CACHE_TTL_MS)) {
    return cached.data;
  }

  if (!GHL_API_KEY) {
    console.warn(`[GHL API] No API Key set for ${city}. Using fallback dataset.`);
    return TICKETS_GENT;
  }

  const citySearchQuery = normalizedCity === 'den_haag' ? 'Den Haag' : (normalizedCity === 'gent' ? 'Gent' : (normalizedCity === 'amsterdam' ? 'Amsterdam' : normalizedCity));

  try {
    const url = `${GHL_API_BASE}/objects/${GHL_TICKETS_OBJECT_KEY}/records/search`;
    console.log(`[GHL API] Fetching live tickets for ${city} (filter: properties.festival_city = ${normalizedCity})...`);
    
    let records: any[] = [];
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${GHL_API_KEY}`,
          'Version': '2021-07-28',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          locationId: GHL_LOCATION_ID,
          page: 1,
          pageLimit: 250,
          filters: [{ field: 'properties.festival_city', operator: 'eq', value: normalizedCity }],
          searchAfter: []
        })
      });

      if (response.ok) {
        const json = await response.json();
        records = json.customObjectRecords || json.records || [];
      }
    } catch (filterErr) {
      console.warn(`[GHL API] Filtered tickets fetch for ${city} encountered error:`, filterErr);
    }

    // Resilient fallback: If direct filter returned 0 records, fetch all records and filter in-memory
    if (!Array.isArray(records) || records.length === 0) {
      try {
        console.info(`[GHL API] Direct filter returned 0 records. Falling back to in-memory festival_city match for ${city}...`);
        const fallbackRes = await fetch(url, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${GHL_API_KEY}`,
            'Version': '2021-07-28',
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            locationId: GHL_LOCATION_ID,
            page: 1,
            pageLimit: 250,
            searchAfter: []
          })
        });
        if (fallbackRes.ok) {
          const fallbackJson = await fallbackRes.json();
          const allRecs = fallbackJson.customObjectRecords || fallbackJson.records || [];
          records = allRecs.filter((r: any) => {
            const p = r.properties || r;
            const c = String(p.festival_city || '').toLowerCase().trim();
            if (normalizedCity === 'gent') return c === 'gent' || c.includes('gent');
            if (normalizedCity === 'den_haag') return c === 'den_haag' || c === 'den haag' || c.includes('haag');
            if (normalizedCity === 'amsterdam') return c === 'amsterdam' || c.includes('amsterdam');
            return false;
          });
        }
      } catch (fbErr) {
        console.warn(`[GHL API] Fallback tickets fetch for ${city} failed:`, fbErr);
      }
    }

    console.log(`[GHL API] Successfully received ${records.length} tickets from GHL for ${city}!`);
    
    if (!Array.isArray(records) || records.length === 0) {
      console.info(`[GHL API] No ticket records found in GHL for ${city}. Using fallback dataset.`);
      return TICKETS_GENT;
    }

    const filteredRecords = records.filter((r: any) => {
      const p = r.properties || r;
      const title = (p.title || '').toLowerCase().trim();
      const slug = (p.festival_slug || '').toLowerCase().trim();
      const category = (p.category || '').toLowerCase().trim();
      if (title.includes('programma volgt')) return false;
      if (title.includes('test') || title.includes('concept') || title.includes('draft') || title.includes('sophie')) return false;
      if (slug.includes('test') || slug.includes('concept') || slug.includes('draft')) return false;
      // Gent 2027: VIP sessie nog niet live zetten conform e-mail klant
      if (normalizedCity === 'gent' && (r.id === '6abba1e80735a7a1a04936a9' || title.includes('vip'))) {
        return false;
      }
      return true;
    });

    const parsedTickets: TicketItem[] = filteredRecords.map((r: any, idx: number) => {
      const p = r.properties || r;
      const rawCategory = (p.category || '').toLowerCase().trim();
      const isComingSoon = p.status_badge === 'comingsoon';
      let isSoldOut = parseGhlBoolean(p.is_sold_out);
      // For Gent 2027: botteling, bootjes en distilleerderij bezoeken zijn actief
      if (normalizedCity === 'gent' && (rawCategory === 'botteling' || rawCategory === 'tram' || rawCategory === 'warehouse')) {
        isSoldOut = false;
      }
      const capacity = rawCategory === 'botteling' ? 75 : (parseInt(p.capacity, 10) || 0);
      const sold = parseInt(p.sold, 10) || 0;
      const rawBadge = String(p.status_badge || '').toLowerCase().trim();
      const effectiveSoldOut = isComingSoon || isSoldOut || rawBadge === 'sold_out' || rawBadge === 'sold-out' || (capacity > 0 && sold >= capacity);

      let statusBadge: any = undefined;
      let statusText: string | undefined = undefined;

      if (isComingSoon) {
        statusBadge = 'comingsoon';
        statusText = 'Binnenkort';
      } else if (effectiveSoldOut) {
        statusBadge = 'sold-out';
        statusText = 'Uitverkocht';
      } else if (rawCategory === 'botteling') {
        statusBadge = 'popular';
        statusText = 'Populair';
      } else if (rawBadge === 'selling_fast' || rawBadge === 'selling-fast') {
        statusBadge = 'selling-fast';
      } else if (rawBadge && rawBadge !== 'none') {
        statusBadge = rawBadge;
      }

      const rawBio = p.ambassador_bio ? String(p.ambassador_bio).trim() : '';
      const rawName = p.ambassador_name ? String(p.ambassador_name).trim() : '';
      const effectiveAmbName = rawName || (rawBio && rawBio.length < 50 ? rawBio : undefined);
      const effectiveAmbBio = (rawName || (rawBio && rawBio.length >= 50)) ? (rawBio || undefined) : undefined;

      let normalizedTime = String(p.time_label || 'Tijd volgt').replace(/(\d{1,2})\.(\d{2})/g, '$1:$2').trim();
      if (normalizedTime && normalizedTime !== 'Tijd volgt' && normalizedTime !== 'Hele dag' && !normalizedTime.toLowerCase().includes('uur')) {
        normalizedTime += ' uur';
      }

      return {
        id: r.id || `ghl-ticket-${idx}`,
        row: idx + 1,
        title: (p.title || 'Ticket').replace(/\s*(?:1[0-9]|2[0-3]):[0-5][0-9]\s*[-–—]\s*(?:1[0-9]|2[0-3]):[0-5][0-9]\s*(?:uur)?/gi, '').trim(),
        price: typeof p.price === 'number' ? p.price : (parseFloat(p.price) || parseFloat(p.ticket_price) || 0),
                date: p.date_label || 'Datum volgt',
        time: p.time_label || 'Tijd volgt',
        day: (() => {
          const rawDay = String(p.day || '').toLowerCase().trim();
          if (rawDay && rawDay !== 'all') return rawDay;
          const dl = String(p.date_label || '').toLowerCase();
          if (dl.includes('vrijdag')) return 'vrijdag';
          if (dl.includes('zaterdag')) return 'zaterdag';
          if (dl.includes('zondag')) return 'zondag';
          return 'all';
        })(),
        daypart: (() => {
          const rawDp = String(p.daypart || '').toLowerCase().trim();
          if (rawDp && rawDp !== 'all') return rawDp;
          const tl = String(p.time_label || '');
          const hm = tl.match(/(\d{1,2}):\d{2}/);
          if (hm) {
            const sh = parseInt(hm[1], 10);
            if (sh < 12) return 'ochtend';
            if (sh < 18) return 'middag';
            return 'avond';
          }
          return 'all';
        })(),
        category: String(p.category || 'entree').toLowerCase().trim(),
        categoryName: p.category ? (p.category.charAt(0).toUpperCase() + p.category.slice(1)) : 'Entreeticket',
        bookingType: p.booking_type || 'Vrij te boeken voor iedereen',
        location: p.location || '',
        capacity: capacity,
        sold: sold,
        isSoldOut: effectiveSoldOut,
        isLowStock: capacity > 0 && (capacity - sold <= 10) && !effectiveSoldOut,
        status: statusBadge,
        statusText: effectiveSoldOut ? 'Uitverkocht' : statusText,
        description: p.ticket_description || p.description || '',
        extra: p.ticket_description || p.description || '',
        ambassadorName: effectiveAmbName,
        ambassadorTitle: p.ambassador_title || undefined,
        ambassadorBio: effectiveAmbBio,
        tastingLineup: p.tasting_lineup
          ? (Array.isArray(p.tasting_lineup) ? p.tasting_lineup : String(p.tasting_lineup).split(/[\n,]+/).map((s: string) => s.trim()).filter(Boolean))
          : undefined
      };
    });

    // Merge items from TICKETS_GENT if not present in GHL
    const ghlIds = new Set(parsedTickets.map(t => t.id));
    const ghlTitles = new Set(parsedTickets.map(t => t.title.toLowerCase().trim()));
    const additionalLocal = TICKETS_GENT.filter(t => 
      !ghlIds.has(t.id) && !ghlTitles.has(t.title.toLowerCase().trim()) &&
      !t.title.toLowerCase().includes('vip')
    );
    const combinedTickets = [...parsedTickets, ...additionalLocal];

    const sortedTickets = sortTickets(combinedTickets);
    ticketsCache[normalizedCity] = { data: sortedTickets, timestamp: now };
    return sortedTickets;
  } catch (err) {
    console.error(`[GHL API] Error fetching tickets for ${city}:`, err);
    return TICKETS_GENT;
  }
}

export async function getStandhouders(city: string = 'gent'): Promise<ExhibitorItem[]> {
  const normalizedCity = city.toLowerCase().replace('-', '_');
  const citySearchQuery = normalizedCity === 'den_haag' ? 'Den Haag' : (normalizedCity === 'gent' ? 'Gent' : (normalizedCity === 'amsterdam' ? 'Amsterdam' : normalizedCity));
  const now = Date.now();
  const cached = standsCache[normalizedCity];

  if (cached && (now - cached.timestamp < CACHE_TTL_MS)) {
    return cached.data;
  }

  if (!GHL_API_KEY) {
    return EXHIBITORS_GENT;
  }

  try {
    const url = `${GHL_API_BASE}/objects/${GHL_STANDS_OBJECT_KEY}/records/search`;
    let records: any[] = [];

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${GHL_API_KEY}`,
          'Version': '2021-07-28',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          locationId: GHL_LOCATION_ID,
          page: 1,
          pageLimit: 250,
          filters: [{ field: 'properties.festival_city', operator: 'eq', value: normalizedCity }],
          searchAfter: []
        })
      });

      if (response.ok) {
        const json = await response.json();
        records = json.customObjectRecords || json.records || [];
      }
    } catch (filterErr) {
      console.warn(`[GHL API] Filtered standhouders fetch for ${city} encountered error:`, filterErr);
    }

    if (!Array.isArray(records) || records.length === 0) {
      try {
        const fallbackRes = await fetch(url, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${GHL_API_KEY}`,
            'Version': '2021-07-28',
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            locationId: GHL_LOCATION_ID,
            page: 1,
            pageLimit: 250,
            searchAfter: []
          })
        });
        if (fallbackRes.ok) {
          const fallbackJson = await fallbackRes.json();
          const allRecs = fallbackJson.customObjectRecords || fallbackJson.records || [];
          records = allRecs.filter((r: any) => {
            const p = r.properties || r;
            const c = String(p.festival_city || '').toLowerCase().trim();
            if (normalizedCity === 'gent') return c === 'gent' || c.includes('gent');
            if (normalizedCity === 'den_haag') return c === 'den_haag' || c === 'den haag' || c.includes('haag');
            if (normalizedCity === 'amsterdam') return c === 'amsterdam' || c.includes('amsterdam');
            return false;
          });
        }
      } catch (fbErr) {
        console.warn(`[GHL API] Fallback standhouders fetch for ${city} failed:`, fbErr);
      }
    }

    if (!Array.isArray(records) || records.length === 0) {
      console.info(`[GHL API] No standhouder records found in GHL for ${city}. Using fallback dataset.`);
      return EXHIBITORS_GENT;
    }

    const parsedStandhouders: ExhibitorItem[] = records.map((r: any) => {
      const p = r.properties || r;
      const rawBrands = p.brands || '';
      const brandsList = Array.isArray(rawBrands)
        ? rawBrands
        : String(rawBrands).split(',').map(b => b.trim()).filter(Boolean);

      return {
        id: String(p.stand_id || r.id),
        name: p.name || 'Standhouder',
        category: p.category || 'world',
        brands: brandsList,
        description: p.stand_description || p.description || '',
        isNotOnMap: parseGhlBoolean(p.is_not_on_map)
      };
    });

    // Merge with static dataset so all 33+ stands remain active even if GHL only has a subset
    const ghlMap = new Map(parsedStandhouders.map(e => [e.id, e]));
    const mergedStandhouders = EXHIBITORS_GENT.map(fallback => {
      const ghlExh = ghlMap.get(fallback.id);
      return ghlExh ? { ...fallback, ...ghlExh } : fallback;
    });
    parsedStandhouders.forEach(ge => {
      if (!EXHIBITORS_GENT.some(fe => fe.id === ge.id)) {
        mergedStandhouders.push(ge);
      }
    });

    const sortedStandhouders = sortStandhouders(mergedStandhouders);
    standsCache[normalizedCity] = { data: sortedStandhouders, timestamp: now };
    return sortedStandhouders;
  } catch (err) {
    console.error(`[GHL API] Error fetching standhouders for ${city}:`, err);
    return EXHIBITORS_GENT;
  }
}
