#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const content = require('../program-data.js');

const PATHS = {
  programs: 'programs.json', stories: 'stories.json', collaborators: 'collaborators.json',
  domain: 'CNAME', mapData: 'generated/map-data.json', sitemap: 'sitemap.xml'
};
const ROOT = path.resolve(__dirname, '..');
const readJson = (root, file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const pretty = value => JSON.stringify(value, null, 2) + '\n';
const escapeXml = value => String(value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'})[ch]);
function validateStories(stories) {
  if (!Array.isArray(stories)) throw new Error('stories.json must contain an array');
  const slugs = new Set();
  for (const story of stories) {
    if (typeof story?.slug !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(story.slug) || slugs.has(story.slug)) throw new Error('Invalid or duplicate story slug: ' + story?.slug);
    slugs.add(story.slug);
    if (typeof story.title !== 'string' || !story.title.trim()) throw new Error(story.slug + ': story title required');
    if (!Number.isFinite(Date.parse(story.publishedAt || story.date || ''))) throw new Error(story.slug + ': invalid story date');
  }
}
function validateCollaborators(data) {
  const names = value => Array.isArray(value) && value.every(name => typeof name === 'string' && name.trim());
  if (!data || !names(data.partners) || !names(data.venues) || !Array.isArray(data.people)) throw new Error('Invalid collaborators.json structure');
  const roles = new Set();
  for (const group of data.people) {
    if (typeof group?.role !== 'string' || !group.role.trim() || roles.has(group.role) || !names(group.names)) throw new Error('Invalid or repeated collaborator role: ' + group?.role);
    roles.add(group.role);
  }
}
function makeSitemap(domain, programs, stories) {
  const host = domain.trim();
  if (!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(host)) throw new Error('Invalid CNAME hostname: ' + host);
  const origin = 'https://' + host;
  const urls = ['/', '/program.html', '/stories.html', '/collaboration.html', '/about.html'];
  for (const program of content.sortPrograms(programs)) {
    if (!content.isMapProgram(program)) continue; // Publications link to their external pages.
    urls.push('/program-item.html?slug=' + encodeURIComponent(program.slug));
  }
  for (const story of content.sortStories(stories)) {
    urls.push('/story.html?slug=' + encodeURIComponent(story.slug));
  }
  const unique = [...new Set(urls)];
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    unique.map(url => '  <url>\n    <loc>' + escapeXml(origin + url) + '</loc>\n  </url>').join('\n') + '\n</urlset>\n';
}
// Pure planning API. The local editor may call it before writing any content changes.
function planContent({programs, stories, collaborators, mapData, domain}) {
  content.validatePrograms(programs);
  validateStories(stories);
  validateCollaborators(collaborators);
  return {
    mapData: content.assignFootprints(programs, mapData),
    sitemap: makeSitemap(domain, programs, stories)
  };
}
function atomicWrite(root, relative, value) {
  const output = path.join(root, relative);
  const current = fs.existsSync(output) ? fs.readFileSync(output, 'utf8') : null;
  if (current === value) return false;
  fs.mkdirSync(path.dirname(output), {recursive: true});
  const temp = output + '.tmp-' + process.pid;
  try {
    fs.writeFileSync(temp, value, 'utf8');
    fs.renameSync(temp, output);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
  return true;
}
function syncContent({root = ROOT, check = false} = {}) {
  const plan = planContent({
    programs: readJson(root, PATHS.programs), stories: readJson(root, PATHS.stories),
    collaborators: readJson(root, PATHS.collaborators), mapData: readJson(root, PATHS.mapData),
    domain: fs.readFileSync(path.join(root, PATHS.domain), 'utf8')
  });
  const outputs = [[PATHS.mapData, pretty(plan.mapData)], [PATHS.sitemap, plan.sitemap]];
  const changed = outputs.filter(([relative, value]) => {
    const filename = path.join(root, relative);
    return !fs.existsSync(filename) || fs.readFileSync(filename, 'utf8') !== value;
  });
  if (check && changed.length) throw new Error('Generated content is stale: ' + changed.map(([name]) => name).join(', ') + '. Run node scripts/sync-content.cjs.');
  if (!check) for (const [file, value] of changed) atomicWrite(root, file, value);
  return {changed: changed.map(([name]) => name), ...plan};
}
if (require.main === module) {
  const flags = process.argv.slice(2);
  if (flags.some(flag => flag !== '--check')) {
    console.error('Usage: node scripts/sync-content.cjs [--check]');
    process.exitCode = 1;
  } else {
    try {
      const result = syncContent({check: flags.includes('--check')});
      console.log(result.changed.length ? 'Updated ' + result.changed.join(', ') : 'Content valid; generated files are current.');
    } catch (error) { console.error(error.message); process.exitCode = 1; }
  }
}
module.exports = {PATHS, planContent, makeSitemap, syncContent, validateStories, validateCollaborators};
