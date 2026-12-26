import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export class Store {
  constructor(dbPath) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.dbPath = dbPath;
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.#migrate();
  }

  #migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY,
        plan TEXT NOT NULL DEFAULT 'free',
        status TEXT NOT NULL DEFAULT 'active',
        creem_customer_id TEXT,
        creem_subscription_id TEXT,
        creem_product_id TEXT,
        customer_email TEXT,
        webhook_url TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audits (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        domain TEXT NOT NULL,
        url TEXT NOT NULL,
        pricing_url TEXT,
        result_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_audits_workspace ON audits(workspace_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS watchlist (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        name TEXT NOT NULL,
        domain TEXT NOT NULL,
        url TEXT NOT NULL,
        frequency_hours INTEGER NOT NULL DEFAULT 24,
        context_monitor_id TEXT,
        last_checked_at TEXT,
        last_change_at TEXT,
        last_status TEXT NOT NULL DEFAULT 'pending',
        created_at TEXT NOT NULL,
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_watchlist_workspace ON watchlist(workspace_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS snapshots (
        id TEXT PRIMARY KEY,
        watch_id TEXT NOT NULL,
        fetched_at TEXT NOT NULL,
        final_url TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        markdown_excerpt TEXT NOT NULL,
        extracted_json TEXT NOT NULL,
        diff_json TEXT,
        has_changes INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY (watch_id) REFERENCES watchlist(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_snapshots_watch ON snapshots(watch_id, fetched_at DESC);

      CREATE TABLE IF NOT EXISTS webhook_events (
        event_id TEXT PRIMARY KEY,
        event_type TEXT NOT NULL,
        workspace_id TEXT,
        processed_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );
    `);
  }

  close() {
    this.db.close();
  }

  // --- Workspaces ---

  ensureWorkspace(workspaceId) {
    const cleanId =
      typeof workspaceId === 'string' && /^[a-zA-Z0-9_-]{4,64}$/.test(workspaceId.trim())
        ? workspaceId.trim()
        : `ws_${crypto.randomBytes(8).toString('hex')}`;

    const existing = this.getWorkspace(cleanId);
    if (existing) return existing;

    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO workspaces (id, plan, status, created_at, updated_at)
         VALUES (?, 'free', 'active', ?, ?)`
      )
      .run(cleanId, now, now);

    return this.getWorkspace(cleanId);
  }

  getWorkspace(workspaceId) {
    if (!workspaceId) return null;
    const row = this.db.prepare(`SELECT * FROM workspaces WHERE id = ?`).get(workspaceId);
    return row ? this.#formatWorkspace(row) : null;
  }

  findWorkspaceByCreemIds({ customerId, subscriptionId, email } = {}) {
    if (subscriptionId) {
      const row = this.db
        .prepare(`SELECT * FROM workspaces WHERE creem_subscription_id = ? LIMIT 1`)
        .get(subscriptionId);
      if (row) return this.#formatWorkspace(row);
    }
    if (customerId) {
      const row = this.db
        .prepare(`SELECT * FROM workspaces WHERE creem_customer_id = ? LIMIT 1`)
        .get(customerId);
      if (row) return this.#formatWorkspace(row);
    }
    if (email) {
      const row = this.db
        .prepare(`SELECT * FROM workspaces WHERE lower(customer_email) = lower(?) LIMIT 1`)
        .get(email);
      if (row) return this.#formatWorkspace(row);
    }
    return null;
  }

  updateWorkspaceEntitlement(
    workspaceId,
    { plan, status, creemCustomerId, creemSubscriptionId, creemProductId, customerEmail }
  ) {
    const ws = this.ensureWorkspace(workspaceId);
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE workspaces
         SET plan = ?,
             status = ?,
             creem_customer_id = COALESCE(?, creem_customer_id),
             creem_subscription_id = COALESCE(?, creem_subscription_id),
             creem_product_id = COALESCE(?, creem_product_id),
             customer_email = COALESCE(?, customer_email),
             updated_at = ?
         WHERE id = ?`
      )
      .run(
        plan ?? ws.plan,
        status ?? ws.status,
        creemCustomerId ?? null,
        creemSubscriptionId ?? null,
        creemProductId ?? null,
        customerEmail ?? null,
        now,
        ws.id
      );
    return this.getWorkspace(ws.id);
  }

  updateWorkspaceWebhook(workspaceId, webhookUrl) {
    const ws = this.ensureWorkspace(workspaceId);
    const now = new Date().toISOString();
    this.db
      .prepare(`UPDATE workspaces SET webhook_url = ?, updated_at = ? WHERE id = ?`)
      .run(webhookUrl || null, now, ws.id);
    return this.getWorkspace(ws.id);
  }

  #formatWorkspace(row) {
    const isPaid =
      (row.plan === 'launch_pass' || row.plan === 'pro_monthly') &&
      row.status !== 'revoked' &&
      row.status !== 'refunded';
    return {
      id: row.id,
      plan: row.plan,
      status: row.status,
      isPaid,
      creemCustomerId: row.creem_customer_id || null,
      creemSubscriptionId: row.creem_subscription_id || null,
      creemProductId: row.creem_product_id || null,
      customerEmail: row.customer_email || null,
      webhookUrl: row.webhook_url || null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  // --- Audits ---

  saveAudit(workspaceId, auditResult) {
    const ws = this.ensureWorkspace(workspaceId);
    const id = auditResult.id || `aud_${crypto.randomBytes(6).toString('hex')}`;
    const createdAt = auditResult.observedAt || new Date().toISOString();
    const record = { ...auditResult, id, workspaceId: ws.id, observedAt: createdAt };

    this.db
      .prepare(
        `INSERT INTO audits (id, workspace_id, domain, url, pricing_url, result_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        ws.id,
        record.domain,
        record.url,
        record.pricingUrl || null,
        JSON.stringify(record),
        createdAt
      );

    // Keep latest 30 audits per workspace to avoid unbounded growth
    this.db
      .prepare(
        `DELETE FROM audits
         WHERE workspace_id = ?
           AND id NOT IN (
             SELECT id FROM audits WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 30
           )`
      )
      .run(ws.id, ws.id);

    return record;
  }

  listAudits(workspaceId, limit = 12) {
    const rows = this.db
      .prepare(
        `SELECT result_json FROM audits WHERE workspace_id = ? ORDER BY created_at DESC LIMIT ?`
      )
      .all(workspaceId, limit);
    return rows.map((r) => JSON.parse(r.result_json));
  }

  getAudit(workspaceId, auditId) {
    const row = this.db
      .prepare(`SELECT result_json FROM audits WHERE workspace_id = ? AND id = ?`)
      .get(workspaceId, auditId);
    return row ? JSON.parse(row.result_json) : null;
  }

  // --- Watchlist & Snapshots ---

  listWatchlist(workspaceId) {
    const items = this.db
      .prepare(`SELECT * FROM watchlist WHERE workspace_id = ? ORDER BY created_at DESC`)
      .all(workspaceId);
    return items.map((item) => {
      const latest = this.db
        .prepare(
          `SELECT id, fetched_at, final_url, content_hash, extracted_json, diff_json, has_changes
           FROM snapshots WHERE watch_id = ? ORDER BY fetched_at DESC LIMIT 1`
        )
        .get(item.id);
      const snapshotCount = this.db
        .prepare(`SELECT COUNT(*) AS count FROM snapshots WHERE watch_id = ?`)
        .get(item.id).count;

      return {
        id: item.id,
        workspaceId: item.workspace_id,
        name: item.name,
        domain: item.domain,
        url: item.url,
        frequencyHours: item.frequency_hours,
        contextMonitorId: item.context_monitor_id || null,
        lastCheckedAt: item.last_checked_at || null,
        lastChangeAt: item.last_change_at || null,
        lastStatus: item.last_status,
        createdAt: item.created_at,
        snapshotCount,
        latestSnapshot: latest
          ? {
              id: latest.id,
              fetchedAt: latest.fetched_at,
              finalUrl: latest.final_url,
              contentHash: latest.content_hash,
              extracted: JSON.parse(latest.extracted_json),
              diff: latest.diff_json ? JSON.parse(latest.diff_json) : null,
              hasChanges: Boolean(latest.has_changes),
            }
          : null,
      };
    });
  }

  getWatchItem(workspaceId, watchId) {
    const row = this.db
      .prepare(`SELECT * FROM watchlist WHERE workspace_id = ? AND id = ?`)
      .get(workspaceId, watchId);
    if (!row) return null;
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      name: row.name,
      domain: row.domain,
      url: row.url,
      frequencyHours: row.frequency_hours,
      contextMonitorId: row.context_monitor_id || null,
      lastCheckedAt: row.last_checked_at || null,
      lastChangeAt: row.last_change_at || null,
      lastStatus: row.last_status,
      createdAt: row.created_at,
    };
  }

  countWatchlist(workspaceId) {
    const row = this.db
      .prepare(`SELECT COUNT(*) AS count FROM watchlist WHERE workspace_id = ?`)
      .get(workspaceId);
    return row ? row.count : 0;
  }

  createWatchItem(workspaceId, { name, domain, url, frequencyHours = 24, contextMonitorId = null }) {
    const ws = this.ensureWorkspace(workspaceId);
    const id = `wat_${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO watchlist (id, workspace_id, name, domain, url, frequency_hours, context_monitor_id, last_status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
      )
      .run(id, ws.id, name, domain, url, frequencyHours, contextMonitorId, now);
    return this.getWatchItem(ws.id, id);
  }

  updateWatchStatus(watchId, { lastCheckedAt, lastChangeAt, lastStatus, contextMonitorId }) {
    this.db
      .prepare(
        `UPDATE watchlist
         SET last_checked_at = COALESCE(?, last_checked_at),
             last_change_at = COALESCE(?, last_change_at),
             last_status = COALESCE(?, last_status),
             context_monitor_id = COALESCE(?, context_monitor_id)
         WHERE id = ?`
      )
      .run(
        lastCheckedAt ?? null,
        lastChangeAt ?? null,
        lastStatus ?? null,
        contextMonitorId ?? null,
        watchId
      );
  }

  deleteWatchItem(workspaceId, watchId) {
    const res = this.db
      .prepare(`DELETE FROM watchlist WHERE workspace_id = ? AND id = ?`)
      .run(workspaceId, watchId);
    return res.changes > 0;
  }

  saveSnapshot(
    watchId,
    { fetchedAt, finalUrl, contentHash, markdownExcerpt, extracted, diff = null, hasChanges = false }
  ) {
    const id = `snp_${crypto.randomBytes(6).toString('hex')}`;
    const ts = fetchedAt || new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO snapshots (id, watch_id, fetched_at, final_url, content_hash, markdown_excerpt, extracted_json, diff_json, has_changes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        watchId,
        ts,
        finalUrl,
        contentHash,
        markdownExcerpt,
        JSON.stringify(extracted),
        diff ? JSON.stringify(diff) : null,
        hasChanges ? 1 : 0
      );

    // Keep latest 25 snapshots per watch item
    this.db
      .prepare(
        `DELETE FROM snapshots
         WHERE watch_id = ?
           AND id NOT IN (
             SELECT id FROM snapshots WHERE watch_id = ? ORDER BY fetched_at DESC LIMIT 25
           )`
      )
      .run(watchId, watchId);

    return {
      id,
      watchId,
      fetchedAt: ts,
      finalUrl,
      contentHash,
      markdownExcerpt,
      extracted,
      diff,
      hasChanges,
    };
  }

  listSnapshots(watchId, limit = 15) {
    const rows = this.db
      .prepare(`SELECT * FROM snapshots WHERE watch_id = ? ORDER BY fetched_at DESC LIMIT ?`)
      .all(watchId, limit);
    return rows.map((row) => ({
      id: row.id,
      watchId: row.watch_id,
      fetchedAt: row.fetched_at,
      finalUrl: row.final_url,
      contentHash: row.content_hash,
      markdownExcerpt: row.markdown_excerpt,
      extracted: JSON.parse(row.extracted_json),
      diff: row.diff_json ? JSON.parse(row.diff_json) : null,
      hasChanges: Boolean(row.has_changes),
    }));
  }

  // --- Idempotent Webhook Events ---

  hasProcessedWebhookEvent(eventId) {
    if (!eventId) return false;
    const row = this.db
      .prepare(`SELECT event_id FROM webhook_events WHERE event_id = ?`)
      .get(eventId);
    return Boolean(row);
  }

  recordWebhookEvent({ eventId, eventType, workspaceId, payload }) {
    const now = new Date().toISOString();
    try {
      this.db
        .prepare(
          `INSERT INTO webhook_events (event_id, event_type, workspace_id, processed_at, payload_json)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(eventId, eventType, workspaceId || null, now, JSON.stringify(payload));
      return true;
    } catch (err) {
      if (String(err.message || '').includes('UNIQUE')) {
        return false;
      }
      throw err;
    }
  }
}
