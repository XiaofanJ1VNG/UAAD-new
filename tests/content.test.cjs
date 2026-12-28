'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../program-data.js');
const sync = require('../scripts/sync-content.cjs');
const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const json = name => JSON.parse(read(name));
const programs = json('programs.json'), stories = json('stories.json'), collaborators = json('collaborators.json');
const mapData = json('generated/map-data.json');
const seedFootprints = {
  "the-substrate-of-extraction": 24,
  "humanoid-fall-flat": 23,
  "orbit": 22,
  "dis-consent-a-night-of-performance-and-installations": 21,
  "worlds-adrift-uaad-x-creative-code-art": 20,
  "attention-distraction": 19,
  "hortus-apertus-x-flora": 18,
  "frankfurt-helmet-louzhang": 17,
  "neuromantics": 16,
  "nodes-i-x-processing-foundation-x-artifice": 14,
  "technomirage-ai-x-speculative-futures": 13,
  "connect-collide-collab": 11,
  "ex-utero-artifice-004-blackbox": 9,
  "jukebox-of-dissonance-the-uaad-festival": 7,
  "transcending-boundaries": 2,
  "technomirage-creative-ai-futures": 15,
  "ghosts-in-the-feedback-loop": 12,
  "reconfiguring-creativity-ai-ethics-and-emerging-practices": 10,
  "jukebox-of-dissonance-the-virtual-exhibition": 8,
  "care-is-art-art-is-care": 6,
  "matrix-of-the-not-yet": 5,
  "unbound-variable-virtual": 4,
  "alt-alterity-an-immersive-virtual-exhibition": 3,
  "ties-that-cannot-be-unbound": 1
};
const sample = (slug, date = '2027-02-01') => ({
  title: slug, slug, section: 'Virtual', mapMode: 'online', startDate: date, venue: {name: 'Online'}, tags: []
});

test('content and checked-in generated files validate', () => {
  assert.doesNotThrow(() => sync.syncContent({root, check: true}));
});
test('historic footprint numbers never change, even if projects are removed', () => {
  for (const [slug, number] of Object.entries(seedFootprints)) assert.equal(mapData.footprintNumbers[slug], number);
  const newSlug = 'fixture-next-program';
  const max = Math.max(...Object.values(mapData.footprintNumbers));
  const updated = C.assignFootprints([...programs, sample(newSlug)], mapData);
  assert.equal(updated.footprintNumbers[newSlug], max + 1);
  const removed = C.assignFootprints(programs, updated);
  assert.equal(removed.footprintNumbers[newSlug], max + 1);
  assert.equal(C.assignFootprints([...programs, sample('fixture-another-program')], removed).footprintNumbers['fixture-another-program'], max + 2);
  assert.equal(C.assignFootprints([...programs, sample(newSlug)], removed).footprintNumbers[newSlug], max + 1);
  assert.equal(mapData.footprintNumbers[newSlug], undefined);
});
test('new publication does not receive a map number', () => {
  const p = {...sample('fixture-publication'), section: 'Publications'};
  assert.equal(C.assignFootprints([...programs, p], mapData).footprintNumbers[p.slug], undefined);
});
test('date ranges, leap years, multi-year dates, ordering', () => {
  assert.equal(C.formatRange('2026-10-23','2026-10-24'), 'Oct 23–24, 2026');
  assert.equal(C.formatRange('2026-12-31','2027-01-02'), 'Dec 31, 2026 – Jan 2, 2027');
  assert.equal(C.formatRange('2026-10-31','2026-11-02'), 'Oct 31 – Nov 2, 2026');
  assert.equal(C.validDate('2026-02-29'), false);
  assert.equal(C.validDate('2028-02-29'), true);
  const multi = {events: [{startDate:'2025-10-30'}, {startDate:'2026-01-29'}]};
  assert.equal(C.formatProgramDate(multi), 'Jan 29, 2026 / Oct 30, 2025');
  assert.equal(C.formatProgramYear(multi), '2026 / 2025');
  assert.equal(C.archiveYear(multi), '2026');
  const order = C.sortPrograms([sample('a','2027-01-01'),sample('b','2027-03-01')]);
  assert.deepEqual(order.map(p=>p.slug), ['b','a']);
});
test('map groups recurring venues by normalized address and keeps all valid coordinates', () => {
  const coordinates = [40.6734, -73.9902];
  const venue = {name:'Test venue', address:'232 Third Street, Brooklyn', city:'NYC', country:'United States', coordinates};
  assert.equal(C.venueKey(venue), C.venueKey({...venue,name:'Another title',address:' 232 THIRD STREET, BROOKLYN '}));
  assert.equal(C.hasCoordinates({coordinates:[100,0]}), false);
  const physical = programs.filter(p => C.isMapProgram(p) && !C.isOnline(p));
  assert.ok(physical.every(p => C.hasCoordinates(p.venue)));
});
test('invalid new edits fail before generated files can change', () => {
  const p = sample('fixture-bad');
  assert.throws(() => C.validatePrograms([p, {...p}]), /duplicate/);
  assert.throws(() => C.validatePrograms([{...p,startDate:'2026-02-30'}]), /invalid date/i);
  assert.throws(() => C.validatePrograms([{...p,section:'IRL',mapMode:'physical'}]), /coordinates/);
  assert.throws(() => C.validatePrograms([{...p,date:'Feb 1'}]), /derived/);
  assert.throws(() => C.assignFootprints([p], null), /ledger/);
});
test('sitemap is unique, uses CNAME and reflects additions/deletions', () => {
  const domain = read('CNAME').trim();
  const p = sample('fixture-sitemap');
  const xml = sync.makeSitemap(domain,[...programs,p],stories);
  const locs = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map(m=>m[1]);
  assert.equal(locs.length,new Set(locs).size);
  assert.ok(locs.every(url=>url.startsWith('https://' + domain + '/')));
  assert.ok(xml.includes('program-item.html?slug=fixture-sitemap'));
  assert.ok(!sync.makeSitemap(domain,programs,stories).includes('program-item.html?slug=fixture-sitemap'));
  assert.equal(locs.length,5+programs.filter(C.isMapProgram).length+stories.length+1);
});
test('public site loaders return complete sorted archive and collaborator content', async () => {
  const originalFetch = global.fetch;
  global.fetch = async name => ({ok:true,json:async()=>json(name)});
  try {
    const publicPrograms = await C.loadPrograms();
    assert.equal(publicPrograms.length,programs.length);
    assert.ok(publicPrograms.every(p=>typeof p.date==='string'&&typeof p.venue==='string'));
    assert.ok(publicPrograms.filter(C.isMapProgram).every(p=>Number.isSafeInteger(p.footprintNumber)));
    for (let i=1;i<publicPrograms.length;i++) assert.ok(C.dateKey(publicPrograms[i-1]) >= C.dateKey(publicPrograms[i]));
    assert.deepEqual(await C.loadCollaborators(),collaborators);
    assert.equal((await C.loadStories()).length,stories.length);
  } finally { global.fetch = originalFetch; }
});
test('site entry points load shared content logic and scripts parse', () => {
  for (const name of ['index.html','program.html','program-item.html','search.html','stories.html','story.html','collaboration.html']) {
    const html = read(name);
    assert.ok(html.includes('program-data.js'),name);
    assert.ok(!html.includes("fetch('venues.json')"),name);
    for (const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
      if (!match[0].includes(' src=') && !match[0].includes('type="application/ld+json"')) assert.doesNotThrow(()=>new Function(match[1]), name);
    }
  }
  for (const name of ['program-data.js','footprints.js','collaboration-data.js']) assert.doesNotThrow(()=>new Function(read(name)),name);
  assert.doesNotMatch(read('footprints.js'),/fetch\('venues\.json'\)/);
});

test('program format determines map type, without adding publications to footprints',()=>{
  assert.equal(C.isOnline({section:'IRL',mapMode:'online'}),false);
  assert.equal(C.isOnline({section:'Virtual',mapMode:'physical'}),true);
  assert.equal(C.isOnline({section:'Publications'}),true);
  assert.equal(C.isMapProgram({section:'Publications'}),false);
  assert.ok(C.programsForSite(programs,mapData).filter(p=>p.section==='IRL').every(p=>!C.isOnline(p)));
  assert.ok(C.programsForSite(programs,mapData).filter(p=>p.section==='Virtual').every(p=>C.isOnline(p)));
  assert.ok(programs.filter(p=>p.section==='Publications').every(p=>!Object.hasOwn(mapData.footprintNumbers,p.slug)));
  const homepage=read('index.html');assert.match(homepage,/id="footprintsTitle">Where We’ve Gathered<\/h2>/);
  assert.match(homepage,/#footprintsTitle\{font-size:clamp\(26px,9vw,138px\)/);
});

test('publication records link to their existing external sales URLs and never receive detail links',()=>{
  const publications=programs.filter(p=>p.section==='Publications');
  assert.ok(publications.length>=3);
  for(const publication of publications){
    assert.equal(C.publicationURL(publication),publication.url);
    assert.equal(C.publicProgramURL(publication),publication.url);
    assert.equal(C.isMapProgram(publication),false);
    assert.ok(!C.footprintPrograms(programs).includes(publication));
    assert.ok(!C.detailPrograms(programs).includes(publication));
    assert.ok(!read('sitemap.xml').includes('program-item.html?slug='+publication.slug+'</loc>'));
    assert.throws(()=>C.validatePrograms([{...publication,url:'javascript:alert(1)'}]),/publication requires an HTTP/);
  }
  assert.equal(C.publicProgramURL({section:'Publications',slug:'x',url:'javascript:alert(1)'}),'program.html');
  assert.equal(C.publicProgramURL({section:'IRL',slug:'test-program'}),'program-item.html?slug=test-program');
  assert.match(read('program.html'),/UAADContent\.publicProgramURL\(p\)/);
  assert.match(read('search.html'),/UAADContent\.publicProgramURL\(p\)/);
  assert.match(read('program-item.html'),/location\.replace\(UAADContent\.publicProgramURL\(item\)\)/);
  assert.match(read('program-item.html'),/render\(item,UAADContent\.detailPrograms\(all\)\)/);
  assert.match(read('tools/content-manager/app.js'),/\/preview\/program\.html\?section=Publications&q=/);
  assert.match(read('index.html'),/data-publication-slug="worlds-unfolding-ideas-and-prompts-for-virtual-world-making"/);
  assert.match(read('footprints.js'),/UAADContent\.footprintPrograms\(p\)/);
});
