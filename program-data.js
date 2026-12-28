/* Shared content rules for site, content validation and the local content manager. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.UAADContent = factory();
})(globalThis, function () {
  'use strict';
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
  function validDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(value + 'T00:00:00Z');
    return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
  }
  function parts(value) {
    if (!validDate(value)) throw new Error('Invalid date: ' + value);
    const [year, month, day] = value.split('-').map(Number);
    return {year, month, day};
  }
  function dateLabel(value, withYear = true) {
    const {year, month, day} = parts(value);
    return MONTHS[month - 1] + ' ' + day + (withYear ? ', ' + year : '');
  }
  function formatRange(start, end) {
    if (!end || end === start) return dateLabel(start);
    const a = parts(start), b = parts(end);
    if (end < start) throw new Error('End date precedes start date');
    if (a.year !== b.year) return dateLabel(start) + ' – ' + dateLabel(end);
    if (a.month !== b.month) return dateLabel(start, false) + ' – ' + dateLabel(end);
    return MONTHS[a.month - 1] + ' ' + a.day + '–' + b.day + ', ' + a.year;
  }
  function occurrences(program) {
    if (Array.isArray(program.events) && program.events.length) {
      return program.events.slice().sort((a, b) => String(b.startDate).localeCompare(String(a.startDate)));
    }
    return [{startDate: program.startDate, endDate: program.endDate}];
  }
  function archiveYear(program) { return occurrences(program)[0].startDate.slice(0, 4); }
  function dateKey(program) { return occurrences(program)[0].startDate; }
  function formatProgramDate(program) {
    return occurrences(program).map(event => formatRange(event.startDate, event.endDate)).join(' / ');
  }
  function formatProgramYear(program) {
    return [...new Set(occurrences(program).flatMap(event => [event.startDate.slice(0, 4), (event.endDate || event.startDate).slice(0, 4)]))].join(' / ');
  }
  function isOnline(program) {
    return program.section === 'Virtual' || program.section === 'Publications';
  }
  function isMapProgram(program) { return program.section !== 'Publications'; }
  function publicationURL(program) {
    if(program?.section!=='Publications'||typeof program.url!=='string')return null;
    try{const url=new URL(program.url);return ['https:','http:'].includes(url.protocol)?program.url:null;}catch{return null;}
  }
  function publicProgramURL(program){
    return program.section==='Publications'?(publicationURL(program)||'program.html'):'program-item.html?slug='+encodeURIComponent(program.slug);
  }
  function detailPrograms(programs){return programs.filter(isMapProgram);}

  function hasCoordinates(venue) {
    return Array.isArray(venue?.coordinates) && venue.coordinates.length === 2 &&
      venue.coordinates.every(Number.isFinite) && Math.abs(venue.coordinates[0]) <= 90 && Math.abs(venue.coordinates[1]) <= 180;
  }
  function normalized(value) { return String(value ?? '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' '); }
  // Address/city identifies a recurrent venue. No request leaves the site for geocoding.
  function venueKey(venue) {
    if (!hasCoordinates(venue)) return null;
    return venue.address
      ? 'address:' + [venue.address, venue.city, venue.country].map(normalized).join('|')
      : 'coordinates:' + venue.coordinates.map(n => n.toFixed(6)).join(',');
  }
  function normalizeProgram(program, mapData) {
    const location = {...program.venue, id: venueKey(program.venue)};
    return {
      ...program,
      location,
      venue: program.venue.displayName || program.venue.name,
      date: formatProgramDate(program),
      year: formatProgramYear(program),
      archiveYear: archiveYear(program),
      archiveDate: formatProgramDate(program).replace(/,?\s*20\d{2}/, ''),
      footprintNumber: mapData?.footprintNumbers?.[program.slug],
    };
  }
  function sortPrograms(programs) {
    return programs.slice().sort((a, b) => dateKey(b).localeCompare(dateKey(a)));
  }
  function programsForSite(programs, mapData) {
    return sortPrograms(programs).map(program => normalizeProgram(program, mapData));
  }
  function footprintPrograms(programs) {
    return programs.filter(program => isMapProgram(program) && program.showOnHome !== false);
  }
  function assignFootprints(programs, mapData) {
    const previous = mapData?.footprintNumbers || {};
    if (mapData?.schemaVersion !== 1 || !mapData.footprintNumbers || typeof previous !== 'object' || Array.isArray(previous)) {
      throw new Error('Missing or incompatible permanent footprint ledger. Restore generated/map-data.json; never reset the ledger.');
    }
    const values = Object.values(previous);
    if (values.some(n => !Number.isSafeInteger(n) || n < 1) || new Set(values).size !== values.length) {
      throw new Error('Invalid or duplicate historical footprint numbers');
    }
    let max = Math.max(0, ...values);
    const next = {...previous};
    const newPrograms = programs.filter(p => isMapProgram(p) && !own(next, p.slug))
      .sort((a, b) => dateKey(a).localeCompare(dateKey(b)) || a.slug.localeCompare(b.slug));
    for (const program of newPrograms) next[program.slug] = ++max;
    return {...mapData, footprintNumbers: next};
  }
  function validatePrograms(programs) {
    if (!Array.isArray(programs)) throw new Error('programs.json must contain an array');
    const slugs = new Set(), locations = new Map();
    for (const program of programs) {
      const {slug} = program || {};
      if (typeof slug !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slugs.has(slug)) throw new Error('Invalid or duplicate program slug: ' + slug);
      slugs.add(slug);
      if (typeof program.title !== 'string' || !program.title.trim()) throw new Error(slug + ': title required');
      if (!['IRL', 'Virtual', 'Publications'].includes(program.section)) throw new Error(slug + ': unsupported section');
      if (program.section==='Publications'&&!publicationURL(program)) throw new Error(slug + ': publication requires an HTTP(S) URL');
      if (!Array.isArray(program.tags) || program.tags.some(tag => typeof tag !== 'string')) throw new Error(slug + ': tags must be strings');
      if ('year' in program || 'date' in program || 'venueId' in program || 'footprintNumber' in program) throw new Error(slug + ': derived fields must not be authored');
      if ('events' in program) {
        if (!Array.isArray(program.events) || !program.events.length || 'startDate' in program || 'endDate' in program) throw new Error(slug + ': use either startDate/endDate or events, not both');
      }
      for (const event of occurrences(program)) {
        if (!validDate(event.startDate) || (event.endDate != null && (!validDate(event.endDate) || event.endDate < event.startDate))) throw new Error(slug + ': invalid date or range');
        if ('date' in event || 'year' in event) throw new Error(slug + ': event contains a derived date');
      }
      if (!program.venue || typeof program.venue.name !== 'string' || !program.venue.name.trim()) throw new Error(slug + ': venue.name required');
      if (program.venue.coordinates != null && !hasCoordinates(program.venue)) throw new Error(slug + ': invalid venue.coordinates (use [latitude,longitude])');
      if (isMapProgram(program) && !isOnline(program) && !hasCoordinates(program.venue)) throw new Error(slug + ': physical program requires coordinates for the map');
      if (hasCoordinates(program.venue)) {
        const v = program.venue;
        if (!v.city || !v.country) throw new Error(slug + ': map venue city and country required');
        const key = venueKey(v);
        const previous = locations.get(key);
        if (previous && (Math.abs(previous[0] - v.coordinates[0]) > 0.00001 || Math.abs(previous[1] - v.coordinates[1]) > 0.00001)) {
          throw new Error(slug + ': recurring venue has inconsistent coordinates; reuse the existing venue values');
        }
        locations.set(key, v.coordinates);
      }
    }
    return programs;
  }
  function sortStories(stories) {
    // ISO timestamp or day-only; keep original date copy (historical dates may intentionally differ).
    const timestamp = story => {
      const n = Date.parse(story.publishedAt || story.date || '');
      return Number.isFinite(n) ? n : -Infinity;
    };
    return stories.slice().sort((a, b) => timestamp(b) - timestamp(a));
  }
  async function readJson(path) {
    const response = await fetch(path);
    if (!response.ok) throw new Error('Unable to load ' + path);
    return response.json();
  }
  async function loadPrograms() {
    const [programs, mapData] = await Promise.all([readJson('programs.json'), readJson('generated/map-data.json')]);
    return programsForSite(programs, mapData);
  }
  async function loadStories() { return sortStories(await readJson('stories.json')); }
  async function loadCollaborators() { return readJson('collaborators.json'); }
  return {
    validDate, dateLabel, formatRange, occurrences, archiveYear, dateKey, formatProgramDate, formatProgramYear,
    isOnline, isMapProgram, publicationURL, publicProgramURL, detailPrograms, hasCoordinates, venueKey, normalizeProgram, sortPrograms, programsForSite,
    footprintPrograms, assignFootprints, validatePrograms, sortStories, loadPrograms, loadStories, loadCollaborators
  };
});
