// Wiki editor: one dialog, a form per page section. Saves only that section's fields.
import { $, $$, api, esc, safeUrl, openDialog, closeDialog, toast, wireRadio, radioValue, state, plural } from './common.js?v=20261220sc';

const CATEGORIES = ['Library & prep', 'Performance', 'Controllers & MIDI', 'Lights & visuals', 'Business & CRM', 'Utilities', 'Other'];
const PRICING = ['Free', 'Paid', 'Open source'];
const PLATFORMS = ['Mac', 'Windows', 'Linux', 'Web', 'iOS', 'Android'];
const MAX_SHOTS = 8;

let box, current;

const picks = (id, all, on, label) => `<div class="picks" id="${id}" role="group" aria-labelledby="${label}">${all.map(v =>
  `<button type="button" class="tag" aria-pressed="${on.includes(v)}">${esc(v)}</button>`).join('')}</div>`;
const picked = id => $$(`#${id} .tag`).filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.textContent.trim());
const val = id => $('#' + id).value.trim();
const linkOf = (a, kind) => ((a.builder.links || []).find(l => l.kind === kind) || {}).url || '';

// Released / Beta (one choice). Shared look with the share form.
export const statusPick = (status, id) => `<div class="field"><span class="flabel" id="${id}-l">Status</span>
  <div class="picks one" role="radiogroup" aria-labelledby="${id}-l" id="${id}">
    <button class="tag" type="button" role="radio" data-v="released" aria-checked="${status !== 'beta'}">Released</button>
    <button class="tag" type="button" role="radio" data-v="beta" aria-checked="${status === 'beta'}">Beta</button>
  </div><span class="hint">Beta = a big work in progress. It gets an orange BETA badge.</span></div>`;

const SECTIONS = {
  basics: a => ({
    title: 'Edit details', example: 'Fixed the name, added Windows…',
    html: `
      <div class="field"><label for="e-name">App name</label><input id="e-name" maxlength="40" value="${esc(a.name)}"></div>
      <div class="field"><label for="e-tag">One line about it</label><input id="e-tag" maxlength="120" value="${esc(a.tagline)}"></div>
      <div class="field"><label for="e-cat">Category</label><select id="e-cat">${CATEGORIES.map(c => `<option${c === a.category ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
      <div class="field"><span class="flabel" id="l-price">Free, Paid or Open source</span>${picks('e-price', PRICING, a.pricing, 'l-price')}</div>
      <div class="field"><span class="flabel" id="l-plat">Runs on</span>${picks('e-plat', PLATFORMS, a.platforms, 'l-plat')}</div>
      <div class="field"><label for="e-tags">Tags <span class="hint">up to 5, commas between</span></label><input id="e-tags" maxlength="140" value="${esc(a.tags.join(', '))}" placeholder="serato, crates, prep"></div>`,
    collect: () => ({
      name: val('e-name'), tagline: val('e-tag'), category: $('#e-cat').value,
      pricing: picked('e-price'), platforms: picked('e-plat'),
      tags: val('e-tags').split(',').map(t => t.trim()).filter(Boolean),
    }),
  }),

  about: a => ({
    title: 'Edit "What it does"', example: 'Fixed a typo, added a feature…',
    html: `
      <div class="field"><label for="e-about">What it does</label>
        <textarea id="e-about" rows="12" maxlength="2000" placeholder="What it does, who it's for, what makes it handy.">${esc(a.about || '')}</textarea>
        <span class="hint">Plain text. A blank line starts a new paragraph. Start lines with "- " for a list.</span></div>`,
    collect: () => ({ about: $('#e-about').value }),
  }),

  links: a => ({
    // Released / Beta: only the builder or a moderator (the server checks too); everyone else doesn't see the picker
    title: (a.locked || []).includes('status') ? 'Edit links' : 'Edit links + status', example: 'Updated the download link, it\'s out of beta…',
    html: `
      ${(a.locked || []).includes('status') ? '' : statusPick(a.status, 'e-status')}
      <div class="field"><label for="e-site">Website</label><input id="e-site" type="url" inputmode="url" placeholder="https://" value="${esc(a.website_url || '')}">
        <span class="hint">${a.source === 'github' ? 'Optional. The download button comes from the GitHub repo.' : 'This is where the Visit site button goes.'}</span></div>`,
    collect: () => ({ website_url: val('e-site'), ...($('#e-status') ? { status: radioValue($('#e-status')) || 'released' } : {}) }),
  }),

  builder: a => ({
    title: 'Edit the Built by box', example: 'Added the builder\'s site…',
    sub: a.claimed ? 'Only you (the builder) can change this.' : 'Until the builder claims this page, anyone can fill this in. Stick to facts.',
    html: `
      ${a.source === 'website' ? `<div class="field"><label for="e-bname">Built by</label><input id="e-bname" maxlength="60" value="${esc(a.builder.name || '')}"></div>` : ''}
      <div class="field"><label for="e-bline">Short line <span class="hint">optional</span></label><input id="e-bline" maxlength="160" value="${esc(a.builder.line || '')}" placeholder="What they do, in a few words"></div>
      <div class="pair">
        <div class="field"><label for="e-bsite">Site</label><input id="e-bsite" type="url" inputmode="url" placeholder="https://" value="${esc(linkOf(a, 'site'))}"></div>
        <div class="field"><label for="e-binsta">Instagram</label><input id="e-binsta" type="url" inputmode="url" placeholder="https://instagram.com/…" value="${esc(linkOf(a, 'instagram'))}"></div>
      </div>`,
    collect: () => {
      const links = [];
      if (val('e-bsite')) links.push({ kind: 'site', url: val('e-bsite') });
      if (linkOf(a, 'github')) links.push({ kind: 'github', url: linkOf(a, 'github') });
      if (val('e-binsta')) links.push({ kind: 'instagram', url: val('e-binsta') });
      const out = { builder_line: val('e-bline'), builder_links: links };
      if (a.source === 'website') out.builder_name = val('e-bname');
      return out;
    },
  }),

  support: a => ({
    title: 'Support link', example: 'Added my Ko-fi…',
    sub: 'Only the builder (or an admin) can change this. It shows as a Support button on the page.',
    html: `
      <div class="field"><label for="e-sup">Buy Me a Coffee, Ko-fi or GitHub Sponsors link <span class="hint">optional</span></label>
        <input id="e-sup" type="url" inputmode="url" placeholder="https://ko-fi.com/yourname" value="${esc(a.support_url || '')}">
        <span class="hint">Links only. Tips go straight to you on that site. DJ AppShare never handles money. Leave it empty to remove the button.</span></div>`,
    collect: () => ({ support_url: val('e-sup') }),
  }),

  shots: a => {
    let list = [...a.shots];
    const draw = () => {
      $('#e-shots').innerHTML = list.length ? list.map((s, i) => `<li>
        <img src="${esc(safeUrl(s))}" alt="Screenshot ${i + 1}">
        <div class="sb">${i ? `<button class="linkbtn" type="button" data-first="${i}">Make first</button>` : '<span class="first">First</span>'}<button class="linkbtn" type="button" data-rm="${i}">Remove</button></div>
      </li>`).join('') : '<li class="none">No screenshots.</li>';
      $('#e-up').hidden = list.length >= MAX_SHOTS;
    };
    // "Refresh from GitHub": the claimed builder or a moderator, GitHub apps only (the server checks again)
    const canPull = a.source === 'github' && !!a.repo && (a.is_builder || !!state.me?.user?.mod);
    return {
      title: 'Edit screenshots', example: 'Added a newer screenshot…',
      html: `<ul class="shotedit" id="e-shots"></ul>
        <div class="shotbtns"><label class="btn" id="e-up"><input type="file" id="e-file" accept="image/png,image/jpeg,image/webp,image/gif" multiple class="sr">Upload images</label>${canPull ? '<button class="btn" type="button" id="e-pull">Refresh from GitHub</button>' : ''}</div>
        <p class="hint" style="margin:var(--s2) 0 var(--s4)">Up to ${MAX_SHOTS}. PNG, JPG, WebP or GIF under 3 MB. Real screenshots of the app only.${canPull ? ' Refresh from GitHub copies every picture the repo shows (README, releases, social preview).' : ''}</p>`,
      mount: () => {
        draw();
        if (canPull) $('#e-pull').onclick = async () => {
          const btn = $('#e-pull'); btn.disabled = true; btn.textContent = 'Looking on GitHub…';
          try {
            const r = await api(`/api/apps/${a.slug}/github-pictures`, { method: 'POST', signal: AbortSignal.timeout(90000) });
            if (!r.shots.length) { toast(r.pictures_error || 'No pictures found on GitHub. Nothing changed.'); }
            else {
              // old links to GitHub pictures are swapped for our own copies; new finds go after what's here
              const prior = list;
              const own = prior.filter(s => s.startsWith('/img/'));
              list = [...new Set([...own, ...r.shots])].slice(0, MAX_SHOTS);
              draw();
              const added = list.filter(s => !prior.includes(s)).length;
              toast(added ? `Added ${plural(added, 'picture')} from GitHub. Remove any you don't want, then Save.`
                : own.length >= MAX_SHOTS ? `Already ${MAX_SHOTS}. Remove some to make room.` : 'Nothing new on GitHub.');
            }
          } catch (x) { $('#ederr').textContent = x.message; }
          btn.disabled = false; btn.textContent = 'Refresh from GitHub';
        };
        $('#e-shots').onclick = e => {
          const f = e.target.dataset.first, r = e.target.dataset.rm;
          if (f) { const [x] = list.splice(+f, 1); list.unshift(x); draw(); }
          if (r) { list.splice(+r, 1); draw(); }
        };
        $('#e-file').onchange = async e => {
          const files = [...e.target.files].slice(0, MAX_SHOTS - list.length);
          e.target.value = '';
          const save = $('#edsave'); save.disabled = true; save.textContent = 'Uploading…';
          for (const file of files) {
            if (file.size > 3 * 1024 * 1024) { toast('Images must be under 3 MB.'); continue; }
            const fd = new FormData(); fd.append('file', file);
            try { const r = await api('/api/upload', { method: 'POST', body: fd }); list.push(r.url); draw(); }
            catch (x) { $('#ederr').textContent = x.message; }
          }
          save.disabled = false; save.textContent = 'Save';
        };
      },
      collect: () => ({ shots: list }),
    };
  },
};

function ensureBox() {
  if (box) return box;
  document.body.insertAdjacentHTML('beforeend', `<div class="scrim" id="editbox" hidden>
    <form class="dialog wide" role="dialog" aria-modal="true" aria-labelledby="edt" novalidate>
      <h2 id="edt">Edit</h2>
      <p id="edsub">Anyone signed in can edit this page. Every change shows in the page history and can be undone.</p>
      <div id="edbody" class="edbody"></div>
      <div class="field edsum"><label for="edsum">What did you change? <span class="hint">optional</span></label>
        <input id="edsum" maxlength="120" placeholder="Fixed a typo, added the Windows version…"></div>
      <p class="formerr" id="ederr" role="alert"></p>
      <div class="row"><button class="btn" type="button" id="edcancel">Cancel</button><button class="btn primary" type="submit" id="edsave">Save</button></div>
    </form>
  </div>`);
  box = $('#editbox');
  box.addEventListener('click', e => { if (e.target === box) closeDialog(box); });
  box.addEventListener('keydown', e => { if (e.key === 'Escape') closeDialog(box); });
  $('#edcancel').onclick = () => closeDialog(box);
  box.addEventListener('click', e => {
    const t = e.target.closest('.picks:not(.one) .tag');   // one-choice groups use wireRadio
    if (t) t.setAttribute('aria-pressed', String(t.getAttribute('aria-pressed') !== 'true'));
  });
  box.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const { a, sec, done } = current;
    const btn = $('#edsave'); btn.disabled = true; btn.textContent = 'Saving…';
    $('#ederr').textContent = '';
    try {
      await api(`/api/apps/${a.slug}`, { method: 'PUT', body: { ...sec.collect(), summary: val('edsum'), base_rev: a.rev } });
      closeDialog(box);
      await done();
    } catch (x) {
      $('#ederr').textContent = x.message;
    } finally { btn.disabled = false; btn.textContent = 'Save'; }
  };
  return box;
}

export function openEditor(a, section, done) {
  const make = SECTIONS[section];
  if (!make) return;
  ensureBox();
  const sec = make(a);
  current = { a, sec, done };
  $('#edt').textContent = sec.title;
  $('#edsub').textContent = sec.sub || 'Anyone signed in can edit this page. Every change shows in the page history and can be undone.';
  $('#edbody').innerHTML = sec.html;
  $('#edsum').value = '';
  $('#edsum').placeholder = sec.example || '';
  $('#ederr').textContent = '';
  $$('#edbody .picks.one').forEach(g => wireRadio(g));
  if (sec.mount) sec.mount();
  openDialog(box);
}
