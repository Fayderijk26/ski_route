/* Supabase: account (inloggen met e-mailcode), tracks in de cloud, vrienden, live locatie, ranglijst. */
/* global supabase, Bus, Prefs, toast */

const SUPABASE_URL = 'https://ylfbrvdngsmxonqheshp.supabase.co';
const SUPABASE_KEY = 'sb_publishable_54s22sBLWY8IcJcfEJvcBA_jErY1Xrj';

const Cloud = {
  sb: null, user: null, profile: null, ok: false, schemaMissing: false,

  async init() {
    if (!window.supabase || !SUPABASE_URL) return;
    try {
      this.sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'piste-auth' },
      });
    } catch (e) { console.error(e); return; }
    this.ok = true;
    this.sb.auth.onAuthStateChange((ev, session) => {
      const u = session ? session.user : null;
      const changed = (u && u.id) !== (this.user && this.user.id);
      this.user = u;
      if (changed) {
        if (u) this.loadProfile().then(() => Bus.emit('auth', this.user));
        else { this.profile = null; Bus.emit('auth', null); }
      }
    });
    const { data } = await this.sb.auth.getSession();
    this.user = data.session ? data.session.user : null;
    if (this.user) await this.loadProfile();
    Bus.emit('auth', this.user);
    window.addEventListener('online', () => Bus.emit('online'));
  },

  get signedIn() { return !!this.user; },

  async signUp(email, password, name) {
    this.pendingName = name;
    const { data, error } = await this.sb.auth.signUp({ email, password, options: { data: { name } } });
    if (error) throw error;
    if (!data.session) throw new Error('Account gemaakt, maar inloggen lukte niet. Probeer in te loggen.');
  },
  async signIn(email, password) {
    const { error } = await this.sb.auth.signInWithPassword({ email, password });
    if (error) throw error;
  },
  async signOut() { await this.sb.auth.signOut(); },

  async loadProfile() {
    if (!this.user) return null;
    const { data, error } = await this.sb.from('profiles').select('*').eq('id', this.user.id).maybeSingle();
    if (error) { this.flagSchema(error); return null; }
    if (!data) {
      const meta = this.user.user_metadata || {};
      const name = this.pendingName || meta.name || (this.user.email || 'Skiër').split('@')[0].replace(/[._]/g, ' ');
      const ins = await this.sb.from('profiles').insert({ id: this.user.id, name: name.charAt(0).toUpperCase() + name.slice(1) }).select().single();
      if (ins.error) { this.flagSchema(ins.error); return null; }
      this.profile = ins.data;
    } else this.profile = data;
    return this.profile;
  },
  async saveProfile(patch) {
    const { data, error } = await this.sb.from('profiles').update(patch).eq('id', this.user.id).select().single();
    if (error) throw error;
    this.profile = data;
    Bus.emit('auth', this.user);
  },

  flagSchema(error) {
    console.warn('Supabase:', error);
    if (/relation|does not exist|schema cache|Could not find/i.test(error.message || '')) {
      this.schemaMissing = true;
      Bus.emit('schemaMissing');
    }
  },

  // ---------- tracks ----------
  // track inkorten voor de cloud: elke ~3 s een punt, afgeronde getallen
  compact(points) {
    const out = [];
    let lastT = -1e12;
    for (let k = 0; k < points.length; k++) {
      const p = points[k];
      if (p[0] - lastT < 2900 && k !== points.length - 1) continue;
      lastT = p[0];
      out.push([p[0], +p[1].toFixed(6), +p[2].toFixed(6), p[3] == null ? null : Math.round(p[3]), Math.round(p[4] || 0), p[5] == null ? null : +p[5].toFixed(1)]);
    }
    return out;
  },

  async saveSession(s) {
    if (!this.user) return false;
    const row = {
      id: s.id, user_id: this.user.id, started_at: new Date(s.start).toISOString(), ended_at: new Date(s.end || Date.now()).toISOString(),
      area: s.area || null, stats: s.stats, runs: s.runs, track: this.compact(s.points),
    };
    const { error } = await this.sb.from('sessions').upsert(row);
    if (error) { this.flagSchema(error); return false; }
    return true;
  },
  async listSessions() {
    if (!this.user) return [];
    const { data, error } = await this.sb.from('sessions').select('id, started_at, ended_at, area, stats, runs')
      .eq('user_id', this.user.id).order('started_at', { ascending: false }).limit(200);
    if (error) { this.flagSchema(error); return []; }
    return data;
  },
  async getTrack(id) {
    const { data, error } = await this.sb.from('sessions').select('track').eq('id', id).single();
    if (error) return null;
    return data.track;
  },
  async deleteSession(id) {
    if (!this.user) return;
    await this.sb.from('sessions').delete().eq('id', id);
  },

  // ---------- vrienden ----------
  async friends() {
    if (!this.user) return [];
    const { data, error } = await this.sb.from('friendships').select('friend_id, profiles:friend_id (id, name, emoji, color)').eq('user_id', this.user.id);
    if (error) { this.flagSchema(error); return []; }
    return data.map((r) => r.profiles).filter(Boolean);
  },
  async addFriend(code) {
    const { data, error } = await this.sb.rpc('add_friend', { code: code.trim().toUpperCase() });
    if (error) throw error;
    return data;
  },
  async removeFriend(id) {
    const { error } = await this.sb.rpc('remove_friend', { other: id });
    if (error) throw error;
  },

  // live locatie delen met vrienden
  async pushLive(pos, state) {
    if (!this.user || !Prefs.get('shareLive', true)) return;
    await this.sb.from('live').upsert({
      user_id: this.user.id, lat: pos.lat, lng: pos.lng, speed: pos.spd || 0,
      state: state.kind, label: state.label || null, updated_at: new Date().toISOString(),
    });
  },
  async clearLive() { if (this.user) await this.sb.from('live').delete().eq('user_id', this.user.id); },
  async friendsLive() {
    if (!this.user) return [];
    const since = new Date(Date.now() - 15 * 60000).toISOString();
    const { data, error } = await this.sb.from('live').select('user_id, lat, lng, speed, state, label, updated_at, profiles:user_id (name, emoji, color)')
      .neq('user_id', this.user.id).gte('updated_at', since);
    if (error) return [];
    return data;
  },

  // ranglijst: totalen per vriend over een periode
  async leaderboard(sinceMs) {
    if (!this.user) return [];
    const friends = await this.friends();
    const ids = [this.user.id, ...friends.map((f) => f.id)];
    const { data, error } = await this.sb.from('sessions').select('user_id, stats, started_at')
      .in('user_id', ids).gte('started_at', new Date(sinceMs).toISOString());
    if (error) return [];
    const by = new Map();
    const me = { id: this.user.id, name: (this.profile && this.profile.name) || 'Ik', emoji: this.profile && this.profile.emoji, color: this.profile && this.profile.color, me: true };
    for (const p of [me, ...friends]) by.set(p.id, { ...p, km: 0, top: 0, vert: 0, runs: 0, days: 0 });
    for (const r of data) {
      const e = by.get(r.user_id); if (!e || !r.stats) continue;
      e.km += r.stats.skiDist || 0; e.vert += r.stats.vertical || 0; e.runs += r.stats.runs || 0; e.days++;
      e.top = Math.max(e.top, r.stats.topSpeed || 0);
    }
    return [...by.values()];
  },
};
