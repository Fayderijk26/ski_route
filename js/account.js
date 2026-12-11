/* Account-scherm: inloggen met e-mailcode, profiel, vriendencode en vrienden. */
/* global $, $$, esc, icon, toast, haptic, Bus, Cloud, Track */

const EMOJIS = ['⛷️', '🏂', '🐻', '🦊', '🐧', '🦅', '🐐', '🐺', '🦄', '🔥', '⚡', '❄️'];
const COLORS = ['#c6ff3d', '#38bdf8', '#f472b6', '#facc15', '#fb923c', '#a78bfa', '#34d399', '#f87171'];

const Account = {
  step: 'email', email: '',

  init() {
    $('accountBack').innerHTML = icon('back');
    $('accountBack').addEventListener('click', () => { $('accountOv').hidden = true; });
    $('avatarBtn').addEventListener('click', () => this.open());
    Bus.on('auth', () => { this.renderAvatar(); if (!$('accountOv').hidden) this.render(); });
    Bus.on('schemaMissing', () => { if (!$('accountOv').hidden) this.render(); });
  },

  avatar(p, cls = '') {
    p = p || {};
    const inner = p.emoji || esc((p.name || '?').charAt(0).toUpperCase());
    return `<span class="av ${cls}" style="--av:${esc(p.color || '#c6ff3d')}">${inner}</span>`;
  },

  renderAvatar() {
    const b = $('avatarBtn');
    if (Cloud.signedIn && Cloud.profile) b.innerHTML = this.avatar(Cloud.profile);
    else b.innerHTML = icon('user');
    b.classList.toggle('in', Cloud.signedIn);
  },

  open(section) {
    $('accountOv').hidden = false;
    this.section = section;
    this.render();
  },

  async render() {
    const body = $('accountBody');
    if (!Cloud.ok) {
      body.innerHTML = '<div class="msg">Inloggen is nu niet beschikbaar (geen internet?). Je skidagen worden op je telefoon bewaard.</div>';
      return;
    }
    if (!Cloud.signedIn) return this.renderLogin();
    if (Cloud.schemaMissing || !Cloud.profile) {
      body.innerHTML = `<div class="msg">Je bent ingelogd als <b>${esc(Cloud.user.email)}</b>, maar de database is nog niet ingericht.
        Voer eenmalig <code>supabase/schema.sql</code> uit in Supabase (SQL Editor).</div><button class="btn" id="aOut">Uitloggen</button>`;
      $('aOut').addEventListener('click', () => Cloud.signOut());
      return;
    }
    const p = Cloud.profile;
    body.innerHTML = `
      <div class="profile">
        ${this.avatar(p, 'xl')}
        <input id="aName" class="name-in" value="${esc(p.name)}" maxlength="24" aria-label="Naam">
        <small>${esc(Cloud.user.email)}</small>
      </div>
      <div class="pick-row" id="aEmoji">${EMOJIS.map((e) => `<button class="${e === p.emoji ? 'on' : ''}" data-e="${e}">${e}</button>`).join('')}</div>
      <div class="pick-row colors" id="aColor">${COLORS.map((c) => `<button class="${c === p.color ? 'on' : ''}" data-c="${c}" style="--c:${c}"></button>`).join('')}</div>

      <h3 class="sec" id="friendsSec">Vrienden</h3>
      <div class="code-card">
        <small>Jouw vriendencode</small>
        <b>${esc(p.friend_code)}</b>
        <button class="btn" id="aShareCode">${icon('share')}Delen</button>
      </div>
      <form class="add-friend" id="aAdd">
        <input id="aCode" placeholder="Code van een vriend" maxlength="6" autocapitalize="characters" autocomplete="off">
        <button class="btn primary" type="submit">${icon('plus')}Toevoegen</button>
      </form>
      <div id="aFriends" class="friends"><span class="spin sm"></span></div>

      <button class="btn ghost wide" id="aOut">Uitloggen</button>`;
    let t;
    $('aName').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => this.save({ name: e.target.value.trim() || 'Skiër' }), 600); });
    $$('#aEmoji button').forEach((b) => b.addEventListener('click', () => this.save({ emoji: b.dataset.e })));
    $$('#aColor button').forEach((b) => b.addEventListener('click', () => this.save({ color: b.dataset.c })));
    $('aShareCode').addEventListener('click', async () => {
      const text = `Voeg me toe in Piste! Mijn code: ${p.friend_code}\n${location.origin + location.pathname}`;
      try { if (navigator.share) { await navigator.share({ text }); return; } } catch (e) { if (e.name === 'AbortError') return; }
      try { await navigator.clipboard.writeText(text); toast('Gekopieerd'); } catch (e) { toast(p.friend_code); }
    });
    $('aAdd').addEventListener('submit', async (e) => {
      e.preventDefault();
      const code = $('aCode').value.trim();
      if (code.length < 4) return;
      try {
        const f = await Cloud.addFriend(code);
        haptic(30);
        toast(`${esc(f.name)} is toegevoegd 🎉`);
        $('aCode').value = '';
        this.renderFriends();
        Track.pollFriends();
      } catch (err) { toast(esc(err.message || 'Toevoegen mislukt')); }
    });
    $('aOut').addEventListener('click', async () => { await Cloud.signOut(); toast('Uitgelogd'); });
    this.renderFriends();
    if (this.section === 'friends') setTimeout(() => $('friendsSec').scrollIntoView({ behavior: 'smooth' }), 100);
  },

  async save(patch) {
    try {
      await Cloud.saveProfile(patch);
      if (patch.emoji || patch.color) this.render();
    } catch (e) { toast('Opslaan mislukt'); }
  },

  async renderFriends() {
    const box = $('aFriends');
    const list = await Cloud.friends();
    if (!$('aFriends')) return;
    box.innerHTML = list.length ? list.map((f) => `<div class="friend-row">${this.avatar(f)}<b>${esc(f.name)}</b><button class="icon-btn" data-id="${f.id}" aria-label="Verwijderen">${icon('trash')}</button></div>`).join('')
      : '<div class="muted">Nog geen vrienden. Deel je code met je skimaatjes.</div>';
    $$('button[data-id]', box).forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('Deze vriend verwijderen?')) return;
      await Cloud.removeFriend(b.dataset.id);
      this.renderFriends();
    }));
  },

  renderLogin() {
    const body = $('accountBody');
    if (this.step === 'code') {
      body.innerHTML = `
        <div class="login">
          <div class="login-ic">${icon('mail')}</div>
          <h2>Check je mail</h2>
          <p>We hebben een code gestuurd naar <b>${esc(this.email)}</b>. Vul hem hieronder in.</p>
          <form id="aCodeForm"><input id="aOtp" inputmode="numeric" autocomplete="one-time-code" maxlength="10" placeholder="123456" class="otp">
          <button class="btn primary big wide" type="submit">Inloggen</button></form>
          <button class="link" id="aRe">Ander e-mailadres</button>
        </div>`;
      $('aOtp').focus();
      $('aCodeForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const b = e.target.querySelector('button'); b.disabled = true; b.innerHTML = '<span class="spin sm"></span>';
        try { await Cloud.verifyCode(this.email, $('aOtp').value); this.step = 'email'; toast('Ingelogd 🎉'); } catch (err) {
          toast('Code klopt niet of is verlopen.'); b.disabled = false; b.textContent = 'Inloggen';
        }
      });
      $('aRe').addEventListener('click', () => { this.step = 'email'; this.render(); });
      return;
    }
    body.innerHTML = `
      <div class="login">
        <div class="login-ic">${icon('users')}</div>
        <h2>Inloggen bij Piste</h2>
        <p>Bewaar je skidagen in de cloud, zie vrienden live op de kaart en strijd om de hoogste topsnelheid. Geen wachtwoord nodig.</p>
        <form id="aMailForm"><input id="aMail" type="email" autocomplete="email" placeholder="jij@voorbeeld.nl" required>
        <button class="btn primary big wide" type="submit">Stuur inlogcode</button></form>
        <small class="fine">Zonder account werkt alles ook; je gegevens blijven dan alleen op deze telefoon.</small>
      </div>`;
    $('aMailForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const b = e.target.querySelector('button'); b.disabled = true; b.innerHTML = '<span class="spin sm"></span>';
      this.email = $('aMail').value.trim();
      try { await Cloud.sendCode(this.email); this.step = 'code'; this.render(); } catch (err) {
        toast(/rate/i.test(err.message) ? 'Even wachten: te veel mails verstuurd. Probeer het over een paar minuten.' : 'Versturen mislukt: ' + esc(err.message));
        b.disabled = false; b.textContent = 'Stuur inlogcode';
      }
    });
  },
};
