/**
 * Report and block, shared by the profile, job, event and message pages.
 *
 *   AlumniModeration.report({ targetType, targetId, label })  -> Promise<boolean> (sent)
 *   AlumniModeration.block(userId, name)                       -> Promise<boolean>
 *   AlumniModeration.unblock(userId)                           -> Promise<boolean>
 *   AlumniModeration.state(userId)                             -> Promise<{ blocked, contactable }>
 */
(function (global) {
  'use strict';

  const API = (location.hostname === 'localhost' || location.hostname === '127.0.0.1') && location.port === '3000' ? 'http://localhost:5001' : '';
  const T = (s) => (global.AlumniI18n && global.AlumniI18n.t ? global.AlumniI18n.t(s) : s);
  const token = () => localStorage.getItem('alumni_auth_token') || '';
  const headers = (extra) => Object.assign({}, extra || {}, token() ? { Authorization: 'Bearer ' + token() } : {});
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const REASONS = [
    ['SPAM', 'Spam or advertising'],
    ['SCAM', 'Scam or asks for money'],
    ['HARASSMENT', 'Harassment or hate'],
    ['INAPPROPRIATE', 'Inappropriate content'],
    ['FAKE', 'Fake profile or impersonation'],
    ['OTHER', 'Something else']
  ];
  const WHAT = { profile: 'Report profile', job: 'Report job', event: 'Report event', conversation: 'Report conversation', group: 'Report group', group_post: 'Report post', story: 'Report story', class_photo: 'Report photo' };

  function injectStyles() {
    if (document.getElementById('moderation-css')) return;
    const css = document.createElement('style');
    css.id = 'moderation-css';
    css.textContent = `
      dialog.mod-dialog { width: min(460px, calc(100vw - 32px)); padding: 0; border: 1px solid var(--line, #e4e6e9); border-radius: 14px;
        background: var(--surface, #fff); color: var(--ink, #111418); box-shadow: 0 24px 60px rgba(17,20,24,.18); }
      dialog.mod-dialog::backdrop { background: rgba(17,20,24,.45); }
      .mod-dialog form { padding: 22px 22px 18px; }
      .mod-dialog h2 { margin: 0 0 4px; font-size: 18px; letter-spacing: -0.01em; }
      .mod-dialog .mod-sub { margin: 0 0 16px; color: var(--muted, #646b73); font-size: 14px; }
      .mod-dialog fieldset { border: 0; margin: 0 0 14px; padding: 0; display: grid; gap: 6px; }
      .mod-dialog legend { font-size: 13px; font-weight: 600; margin-bottom: 8px; padding: 0; }
      .mod-reason { display: flex; align-items: center; gap: 10px; padding: 9px 12px; border: 1px solid var(--line, #e4e6e9); border-radius: 10px; cursor: pointer; font-size: 14px; }
      .mod-reason:has(input:checked) { border-color: var(--ink, #111418); background: var(--surface-tint, #f6f7f8); }
      .mod-reason input { margin: 0; accent-color: var(--ink, #111418); }
      .mod-dialog label.mod-label { display: block; font-size: 13px; font-weight: 600; margin: 4px 0 6px; }
      .mod-dialog textarea { width: 100%; min-height: 84px; box-sizing: border-box; resize: vertical; font: inherit; font-size: 14px;
        padding: 10px 12px; border: 1px solid var(--line-strong, #d0d4d9); border-radius: 10px; background: var(--surface, #fff); color: inherit; }
      .mod-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; }
      .mod-msg { min-height: 18px; margin-top: 10px; font-size: 13px; color: var(--danger, #b42318); }
      .mod-msg.ok { color: var(--success, #0b7a5f); }
      .mod-note { font-size: 12px; color: var(--muted, #646b73); margin: 10px 0 0; }
      .safety-links { display: flex; flex-wrap: wrap; gap: 4px 14px; margin-top: 4px; font-size: 13px; }
      .safety-links button { background: none; border: 0; padding: 4px 0; color: var(--muted, #646b73); font: inherit; cursor: pointer; text-decoration: underline; text-underline-offset: 3px; }
      .safety-links button:hover { color: var(--ink, #111418); }
    `;
    document.head.appendChild(css);
  }

  function report({ targetType, targetId, label }) {
    injectStyles();
    return new Promise((resolve) => {
      const dlg = document.createElement('dialog');
      dlg.className = 'mod-dialog';
      dlg.setAttribute('aria-labelledby', 'modTitle');
      dlg.innerHTML = `
        <form method="dialog" novalidate>
          <h2 id="modTitle">${esc(T(WHAT[targetType] || 'Report'))}</h2>
          <p class="mod-sub user-content">${esc(label || '')}</p>
          <fieldset>
            <legend>${esc(T("What's wrong?"))}</legend>
            ${REASONS.map(([v, t]) => `<label class="mod-reason"><input type="radio" name="reason" value="${v}"><span>${esc(T(t))}</span></label>`).join('')}
          </fieldset>
          <label class="mod-label" for="modDetails">${esc(T('Details'))} <span style="font-weight:400;color:var(--muted)">${esc(T('(optional)'))}</span></label>
          <textarea id="modDetails" maxlength="1000" placeholder="${esc(T('Anything that helps an admin understand the problem'))}"></textarea>
          <p class="mod-note">${esc(T('Reports are confidential. The member is not told who reported them.'))}</p>
          <div class="mod-msg" role="status"></div>
          <div class="mod-actions">
            <button type="button" class="btn btn-secondary btn-sm" data-cancel>${esc(T('Cancel'))}</button>
            <button type="submit" class="btn btn-primary btn-sm" data-send>${esc(T('Send report'))}</button>
          </div>
        </form>`;
      document.body.appendChild(dlg);
      const msg = dlg.querySelector('.mod-msg');
      let sent = false;
      const close = () => { dlg.close(); };
      dlg.addEventListener('close', () => { dlg.remove(); resolve(sent); });
      dlg.querySelector('[data-cancel]').addEventListener('click', close);
      dlg.querySelector('form').addEventListener('submit', async (e) => {
        e.preventDefault();
        if (sent) return close();
        const reason = (dlg.querySelector('input[name="reason"]:checked') || {}).value;
        if (!reason) { msg.className = 'mod-msg'; msg.textContent = T('Choose a reason.'); return; }
        const btn = dlg.querySelector('[data-send]');
        btn.disabled = true;
        try {
          const res = await fetch(API + '/api/reports', {
            method: 'POST',
            headers: headers({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({ targetType, targetId, reason, details: dlg.querySelector('#modDetails').value.trim() })
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.success) throw new Error(data.error || 'Could not send the report.');
          sent = true;
          msg.className = 'mod-msg ok';
          msg.textContent = T(data.message || 'Thanks for letting us know. An admin will review it.');
          dlg.querySelector('fieldset').disabled = true;
          dlg.querySelector('#modDetails').disabled = true;
          dlg.querySelector('[data-cancel]').hidden = true;
          btn.textContent = T('Done');
          btn.disabled = false;
          btn.focus();
        } catch (err) {
          msg.className = 'mod-msg';
          msg.textContent = T(err.message);
          btn.disabled = false;
        }
      });
      dlg.showModal();
      const first = dlg.querySelector('input[name="reason"]');
      if (first) first.focus();
    });
  }

  async function call(method, userId) {
    const res = await fetch(API + '/api/users/' + encodeURIComponent(userId) + '/block', { method, headers: headers() }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    if (!res || !res.ok) {
      if (method !== 'GET') global.alert(T(data.error || 'Something went wrong. Please try again.'));
      return null;
    }
    return data;
  }

  async function block(userId, name) {
    const first = String(name || '').split(' ')[0] || T('this member');
    if (!global.confirm(T('Block ' + first + '? They won\'t be able to message you or send you requests, and you won\'t be able to message them. They are not notified.'))) return false;
    return Boolean(await call('PUT', userId));
  }

  async function unblock(userId) { return Boolean(await call('DELETE', userId)); }

  async function state(userId) {
    if (!token() || !userId) return { blocked: false, contactable: true };
    return (await call('GET', userId)) || { blocked: false, contactable: true };
  }

  global.AlumniModeration = { report, block, unblock, state, injectStyles };
})(window);
