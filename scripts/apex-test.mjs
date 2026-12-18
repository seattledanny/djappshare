import w from '../src/worker.js';
const env = { APEX_HOST: 'djappshare.org', SITE_URL: 'https://www.djappshare.org' };
const r = await w.fetch(new Request('https://djappshare.org/app/cratescrape?x=1'), env);
console.log(r.status, r.headers.get('location'));
