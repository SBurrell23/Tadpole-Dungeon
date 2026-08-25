import { HOST_ID } from './config.js';
import { hashString } from './rng.js';

const HEARTBEAT_MS = 1500;
const HOST_TIMEOUT_MS = 3500;   // ~27 missed ticks: the host is really gone
const CLIENT_TIMEOUT_MS = 8000; // ~5 missed heartbeats

/**
 * Peer plumbing. Everyone races to claim HOST_ID; the winner is the host and
 * runs the authoritative simulation, everyone else connects to it.
 *
 * When the host vanishes, the remaining peers all run the same deterministic
 * "random" election over the last roster they saw, so they agree on the new
 * host without needing to talk to each other first.
 */
export class Net {
  constructor(opts) {
    this.opts = opts; // {profile, onStatus, onBecameHost, onHostData, onPeerLeft, onClientData, onRoleChange}
    this.peer = null;
    this.isHost = false;
    this.myId = null;
    this.conns = new Map();
    this.hostConn = null;
    this.roster = [];
    this.electionEpoch = 0;
    this.bank = 0;
    this.electing = false;
    this.destroyed = false;
    this.lastHostMsg = 0;
    this.lastSeen = new Map();
    this._timers = [];
  }

  status(msg) { this.opts.onStatus(msg); }

  start() {
    this.status('Looking for a pond...');
    this._claimHostId(0);
    // A dropped peer does not reliably fire "close", so both roles fall back
    // to noticing that the other side has gone quiet.
    this._timers.push(setInterval(() => this._watchdog(), 1000));
    this._timers.push(setInterval(() => this._heartbeat(), HEARTBEAT_MS));
  }

  _heartbeat() {
    if (this.destroyed || this.isHost) return;
    if (this.hostConn && this.hostConn.open) {
      // Doubles as a re-join, so a client the host pruned by mistake heals.
      this.sendToHost({ t: 'join', ...this.opts.profile(), bank: this.bank });
    }
  }

  _watchdog() {
    if (this.destroyed) return;
    const now = Date.now();
    if (this.isHost) {
      for (const [peerId, conn] of [...this.conns]) {
        const seen = this.lastSeen.get(peerId) || 0;
        if (now - seen > CLIENT_TIMEOUT_MS) {
          this.conns.delete(peerId);
          this.lastSeen.delete(peerId);
          try { conn.close(); } catch (e) { /* noop */ }
          this.opts.onPeerLeft(peerId);
        }
      }
    } else if (this.hostConn && !this.electing && this.lastHostMsg) {
      if (now - this.lastHostMsg > HOST_TIMEOUT_MS) this._onHostLost();
    }
  }

  /** Try to register as HOST_ID. Failure means somebody else got there first. */
  _claimHostId(attempt) {
    if (this.destroyed) return;
    // debug 0: "ID is taken" is the expected answer here, not a fault worth
    // shouting about in the console.
    const peer = new Peer(HOST_ID, { debug: 0 });
    this.peer = peer;
    let settled = false;

    peer.on('open', () => {
      if (settled || this.destroyed) return;
      settled = true;
      this._becomeHost();
    });

    peer.on('error', (err) => {
      if (settled || this.destroyed) return;
      if (err.type === 'unavailable-id') {
        settled = true;
        try { peer.destroy(); } catch (e) { /* already gone */ }
        if (this.electing && attempt < 40) {
          // We won the election but the old host's id has not expired yet.
          setTimeout(() => this._claimHostId(attempt + 1), 700);
        } else {
          this._startClient();
        }
      } else if (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error') {
        settled = true;
        try { peer.destroy(); } catch (e) { /* already gone */ }
        this.status('Signalling server unreachable, retrying...');
        setTimeout(() => this._claimHostId(attempt + 1), 1500);
      }
    });
  }

  _becomeHost() {
    this.isHost = true;
    this.electing = false;
    this.myId = HOST_ID;
    this.hostConn = null;
    this.lastHostMsg = 0;
    this.conns.clear();
    this.lastSeen.clear();
    this.peer.on('connection', (conn) => this._attach(conn));
    this.peer.on('error', (err) => {
      if (err.type !== 'peer-unavailable') this.status('Peer error: ' + err.type);
    });
    this.peer.on('disconnected', () => {
      if (!this.destroyed) { try { this.peer.reconnect(); } catch (e) { /* noop */ } }
    });
    this.opts.onBecameHost();
    this.opts.onRoleChange();
  }

  _attach(conn) {
    conn.on('open', () => {
      this.conns.set(conn.peer, conn);
      this.lastSeen.set(conn.peer, Date.now());
    });
    conn.on('data', (data) => {
      this.lastSeen.set(conn.peer, Date.now());
      this.opts.onHostData(conn.peer, data);
    });
    const gone = () => {
      this.conns.delete(conn.peer);
      this.lastSeen.delete(conn.peer);
      this.opts.onPeerLeft(conn.peer);
    };
    conn.on('close', gone);
    conn.on('error', gone);
  }

  _startClient() {
    if (this.destroyed) return;
    this.isHost = false;
    const peer = new Peer({ debug: 1 });
    this.peer = peer;
    peer.on('open', (id) => {
      this.myId = id;
      this._connectToHost(0);
    });
    peer.on('error', (err) => {
      if (err.type === 'peer-unavailable') return; // handled by the connect timeout
      if (err.type === 'unavailable-id') return;
      this.status('Peer error: ' + err.type);
    });
    peer.on('disconnected', () => {
      if (!this.destroyed) { try { peer.reconnect(); } catch (e) { /* noop */ } }
    });
    this.opts.onRoleChange();
  }

  _connectToHost(attempt) {
    if (this.destroyed || !this.peer || this.peer.destroyed) return;
    this.status(attempt === 0 ? 'Swimming to the pond...' : 'Waiting for the new host...');
    const conn = this.peer.connect(HOST_ID, { reliable: true });
    let opened = false;

    conn.on('open', () => {
      opened = true;
      this.electing = false;
      this.hostConn = conn;
      this.lastHostMsg = Date.now();
      this.status('Connected');
      this.sendToHost({ t: 'join', ...this.opts.profile(), bank: this.bank });
      this.opts.onRoleChange();
    });
    conn.on('data', (data) => {
      this.lastHostMsg = Date.now();
      this.opts.onClientData(data);
    });
    conn.on('close', () => { if (opened) this._onHostLost(); });
    conn.on('error', () => { if (opened) this._onHostLost(); });

    setTimeout(() => {
      if (opened || this.destroyed) return;
      try { conn.close(); } catch (e) { /* noop */ }
      if (attempt < 60) this._connectToHost(attempt + 1);
      else this.status('Could not reach a host. Reload to try again.');
    }, 2000);
  }

  sendToHost(msg) {
    if (this.hostConn && this.hostConn.open) this.hostConn.send(msg);
  }

  broadcast(msg) {
    for (const conn of this.conns.values()) {
      if (conn.open) conn.send(msg);
    }
  }

  /** Remember who is in the pond, so an election can be run without the host. */
  updateRoster(ids, epoch) {
    this.roster = ids.filter((id) => id !== HOST_ID);
    this.electionEpoch = epoch;
  }

  _onHostLost() {
    if (this.destroyed || this.electing || this.isHost) return;
    this.electing = true;
    this.hostConn = null;
    this.status('The host left the pond. Picking a new one...');

    const candidates = this.roster.slice();
    if (!candidates.includes(this.myId)) candidates.push(this.myId);
    candidates.sort();
    // Deterministic but unpredictable: everybody hashes the same roster with
    // the same epoch, so everybody picks the same winner.
    let winner = candidates[0];
    let best = Infinity;
    for (const id of candidates) {
      const h = hashString(id + ':' + this.electionEpoch);
      if (h < best) { best = h; winner = id; }
    }
    this.opts.onHostLost(winner === this.myId);

    if (winner === this.myId) {
      this.status('You are the new host. Digging a fresh dungeon...');
      try { this.peer.destroy(); } catch (e) { /* noop */ }
      setTimeout(() => this._claimHostId(0), 600);
    } else {
      setTimeout(() => this._connectToHost(1), 1200);
    }
  }

  destroy() {
    this.destroyed = true;
    for (const t of this._timers) clearInterval(t);
    this._timers = [];
    try { this.peer && this.peer.destroy(); } catch (e) { /* noop */ }
  }
}
