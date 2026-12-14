import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { FocusReturn, focusById } from '../../shared/focus-return';
import { DbConsoleService } from '../../core/services/db-console.service';
import {
  DbConsoleCapabilities, MongoCollectionSummary, MongoConsolePage,
} from '../../core/models/db-console.models';

type Operation = 'find' | 'aggregate' | 'distinct';
type ResultView = 'table' | 'json';

/** How many top-level fields the table view shows before it stops adding columns. */
const MAX_COLUMNS = 12;

/**
 * A query editor for the app's own MongoDB — what a SQL console is for a relational app.
 *
 * Nothing here decides what is safe to run: the API validates every query (no server-side JavaScript,
 * read-only aggregations, secret fields redacted) and caps every result. Edits and deletes are one
 * document at a time, by `_id`, because a mistyped filter that rewrites a collection is the classic way
 * to lose data from a console.
 */
@Component({
  selector: 'app-db-console',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="page">
      <header class="page-head">
        <div>
          <h1 class="page-title">Database</h1>
          <p class="subtitle">
            Query and edit <strong>{{ caps()?.database || 'the app database' }}</strong> directly.
            @if (caps() && !caps()!.canWrite) { <span class="badge neutral">read-only</span> }
          </p>
        </div>
        <div class="ops">
          @if (caps()?.canWrite && collection()) {
            <button class="btn-primary btn-sm" type="button" (click)="openInsert()">+ Insert document</button>
          }
          <button class="btn-secondary btn-sm" [class.btn-spin]="listing()" type="button" (click)="loadCollections()" [disabled]="busy() || listing()">Refresh</button>
        </div>
      </header>

      <div class="grid">
        <nav class="col list" aria-label="Collections">
          <div class="list-head">
            <label class="sr-only" for="db-coll-filter">Filter collections</label>
            <input id="db-coll-filter" class="input" type="search" placeholder="Filter collections…" autocomplete="off"
                   [ngModel]="collectionQuery()" (ngModelChange)="collectionQuery.set($event)" />
          </div>
          <div class="list-body" [attr.aria-busy]="listing()">
            @for (c of visibleCollections(); track c.name) {
              <button class="row" type="button" [class.on]="c.name === collection()" [attr.aria-current]="c.name === collection() ? 'true' : null" (click)="select(c.name)">
                <span class="name">{{ c.name }}</span>
                <span class="count" [attr.aria-label]="'about ' + c.estimatedCount + ' documents'">{{ c.estimatedCount | number }}</span>
              </button>
            }
            @if (listing() && !collections().length) {
              <p class="muted pad" role="status">Loading collections…</p>
            } @else if (listError()) {
              <div class="pad">
                <p class="muted">Collections could not be listed.</p>
                <button class="btn-secondary btn-sm" type="button" (click)="loadCollections()">Try again</button>
              </div>
            } @else if (!visibleCollections().length) {
              <p class="muted pad">{{ collections().length ? 'No collections match.' : 'No collections.' }}</p>
            }
          </div>
        </nav>

        <section class="col editor" aria-label="Query editor">
          @if (collection(); as name) {
            <div class="tabs">
              <h2 class="coll-name">{{ name }}</h2>
              <div class="segmented" role="group" aria-label="Operation">
                @for (op of operations; track op) {
                  <button class="tab" type="button" [class.on]="operation() === op" [attr.aria-pressed]="operation() === op" (click)="setOperation(op)">{{ op }}</button>
                }
              </div>
              <span class="spacer"></span>
              <button class="btn-ghost btn-sm" type="button" [disabled]="busy()" (click)="showIndexes()">Indexes</button>
            </div>

            <form (submit)="$event.preventDefault(); run()">
              @if (operation() === 'find') {
                <div class="field">
                  <label class="field-label" for="db-filter">Filter (JSON) — <code>&#123;&#125;</code> matches everything</label>
                  <textarea id="db-filter" name="filter" class="input mono" rows="3" [(ngModel)]="filter" spellcheck="false"
                            placeholder='{ "status": "new" }' (keydown.control.enter)="run()" (keydown.meta.enter)="run()"></textarea>
                </div>
                <div class="grid-2">
                  <div class="field">
                    <label class="field-label" for="db-sort">Sort</label>
                    <input id="db-sort" name="sort" class="input mono" [(ngModel)]="sort" spellcheck="false" placeholder='{ "createdAt": -1 }'>
                  </div>
                  <div class="field">
                    <label class="field-label" for="db-proj">Projection</label>
                    <input id="db-proj" name="projection" class="input mono" [(ngModel)]="projection" spellcheck="false" placeholder='{ "name": 1 }'>
                  </div>
                </div>
                <div class="grid-2">
                  <div class="field">
                    <label class="field-label" for="db-skip">Skip</label>
                    <input id="db-skip" name="skip" class="input" type="number" min="0" [(ngModel)]="skip">
                  </div>
                  <div class="field">
                    <label class="field-label" for="db-limit">Limit (max {{ caps()?.maxLimit ?? 200 }})</label>
                    <input id="db-limit" name="limit" class="input" type="number" min="1" [max]="caps()?.maxLimit ?? 200" [(ngModel)]="limit">
                  </div>
                </div>
                <div class="run">
                  <button class="btn-primary" [class.btn-spin]="busy()" type="submit" [disabled]="busy()">{{ busy() ? 'Running…' : 'Run' }}</button>
                  <button class="btn-secondary" type="button" (click)="runCount()" [disabled]="busy()">Count</button>
                  <span class="hint kbd-hint"><kbd>Ctrl</kbd> + <kbd>Enter</kbd> runs the query</span>
                </div>
              }

              @if (operation() === 'aggregate') {
                <div class="field">
                  <label class="field-label" for="db-pipeline">Pipeline (JSON array) — read-only stages only</label>
                  <textarea id="db-pipeline" name="pipeline" class="input mono" rows="8" [(ngModel)]="pipeline" spellcheck="false"
                            placeholder='[ { "$match": {} }, { "$group": { "_id": "$status", "n": { "$sum": 1 } } } ]'
                            (keydown.control.enter)="run()" (keydown.meta.enter)="run()"></textarea>
                </div>
                <div class="field narrow">
                  <label class="field-label" for="db-agg-limit">Limit</label>
                  <input id="db-agg-limit" name="aggLimit" class="input" type="number" min="1" [(ngModel)]="limit">
                </div>
                <div class="run"><button class="btn-primary" [class.btn-spin]="busy()" type="submit" [disabled]="busy()">{{ busy() ? 'Running…' : 'Run' }}</button></div>
              }

              @if (operation() === 'distinct') {
                <div class="grid-2">
                  <div class="field">
                    <label class="field-label" for="db-field">Field <span class="req" aria-hidden="true">*</span></label>
                    <input id="db-field" name="field" class="input mono" [(ngModel)]="field" spellcheck="false" placeholder="status" required>
                  </div>
                  <div class="field">
                    <label class="field-label" for="db-dfilter">Filter</label>
                    <input id="db-dfilter" name="dfilter" class="input mono" [(ngModel)]="filter" spellcheck="false" placeholder='{ }'>
                  </div>
                </div>
                <div class="run"><button class="btn-primary" [class.btn-spin]="busy()" type="submit" [disabled]="busy() || !field.trim()">{{ busy() ? 'Running…' : 'Run' }}</button></div>
              }
            </form>

            <div aria-live="polite">
              @if (message()) { <p class="message">{{ message() }}</p> }
            </div>

            @if (page(); as p) {
              <div class="result-head">
                <span class="muted">{{ p.returned }} document(s) in {{ p.elapsedMilliseconds }} ms
                  @if (p.hasMore) { · more available, raise the limit or skip }
                  @if (p.redacted) { · <strong>secret fields redacted</strong> }
                </span>
                <span class="segmented" role="group" aria-label="Result view">
                  @for (v of views; track v) {
                    <button class="tab xs" type="button" [class.on]="view() === v" [attr.aria-pressed]="view() === v" (click)="view.set(v)">{{ v }}</button>
                  }
                </span>
              </div>

              @if (!rows().length) {
                <p class="empty">No documents matched.</p>
              } @else if (view() === 'table') {
                <div class="table-scroll" tabindex="0" aria-label="Query results">
                  <table class="results">
                    <thead><tr>
                      @for (c of columns(); track c) { <th scope="col">{{ c }}</th> }
                      @if (caps()?.canWrite) { <th scope="col" class="actions-head">Actions</th> }
                    </tr></thead>
                    <tbody>
                      @for (row of rows(); track $index) {
                        <tr>
                          @for (c of columns(); track c) { <td [title]="cell(row, c)" [class.num]="isNumber(row, c)">{{ cell(row, c) }}</td> }
                          @if (caps()?.canWrite) {
                            <td class="actions">
                              <button class="btn-ghost btn-sm" type="button" [attr.aria-label]="'Edit document ' + (rowId(row) || $index + 1)" (click)="openEdit($index)">Edit</button>
                              <button class="btn-ghost btn-sm danger" type="button" [disabled]="busy()" [attr.aria-label]="'Delete document ' + (rowId(row) || $index + 1)" (click)="remove($index)">Delete</button>
                            </td>
                          }
                        </tr>
                      }
                    </tbody>
                  </table>
                </div>
              } @else {
                <pre class="json" tabindex="0" aria-label="Query results as JSON">{{ prettyDocuments() }}</pre>
              }
            }

            @if (values().length) {
              <pre class="json" tabindex="0" aria-label="Values">{{ values().join('\n') }}</pre>
            }
          } @else {
            <div class="empty pick">
              <strong>Pick a collection to query it.</strong>
              <span class="muted">Choose one from the list{{ collections().length ? ' (' + collections().length + ' available)' : '' }}.</span>
            </div>
          }
        </section>
      </div>

      @if (editing() !== null) {
        <div class="scrim" (click)="closeEditor()">
          <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="db-dialog-title" aria-describedby="db-dialog-desc"
               (click)="$event.stopPropagation()" (keydown.escape)="closeEditor()">
            <div class="dialog-head">
              <h2 id="db-dialog-title">{{ editing() === -1 ? 'Insert document' : 'Edit document' }}</h2>
              <button class="icon-btn" type="button" aria-label="Close" (click)="closeEditor()">✕</button>
            </div>
            <p id="db-dialog-desc" class="muted small">
              @if (editing() === -1) {
                A new document in <strong>{{ collection() }}</strong>. Leave out <code>_id</code> to have one generated.
              } @else {
                Saved as a <code>$set</code> of the fields you changed, plus <code>$unset</code> for any you
                removed. <code>_id</code> cannot be changed. Redacted values are not written back.
              }
            </p>
            <label class="sr-only" for="db-draft">Document JSON</label>
            <textarea id="db-draft" class="input mono" rows="16" [(ngModel)]="draft" spellcheck="false"
                      [attr.aria-invalid]="!!dialogError()" aria-describedby="db-dialog-err"></textarea>
            <div aria-live="assertive">
              @if (dialogError()) { <p id="db-dialog-err" class="message error">{{ dialogError() }}</p> }
            </div>
            <div class="form-actions">
              <button class="btn-primary" [class.btn-spin]="busy()" type="button" (click)="save()" [disabled]="busy()">{{ busy() ? 'Saving…' : 'Save' }}</button>
              <button class="btn-secondary" type="button" (click)="closeEditor()">Cancel</button>
            </div>
          </div>
        </div>
      }

      @if (error()) {
        <div class="toast" role="alert">
          <span class="grow">{{ error() }}</span>
          <button class="btn-link dismiss" type="button" aria-label="Dismiss error" (click)="error.set(null)">✕</button>
        </div>
      }
    </div>
  `,
  styles: [`
    .page { display: grid; gap: var(--space-4); }
    .page-head { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--space-3); flex-wrap: wrap; }
    .subtitle { margin: var(--space-1) 0 0; }
    .ops { display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .grid { display: grid; grid-template-columns: 260px minmax(0, 1fr); gap: var(--space-4); align-items: start; }
    .col { border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--surface); box-shadow: var(--shadow-sm); overflow: hidden; }
    .list { display: flex; flex-direction: column; max-height: 78vh; }
    .list-head { padding: var(--space-2); border-bottom: 1px solid var(--border); }
    .list-body { overflow-y: auto; }
    .row { display: flex; justify-content: space-between; align-items: center; gap: var(--space-2); width: 100%; text-align: left; background: none;
      border: none; border-bottom: 1px solid var(--border); padding: var(--space-2) var(--space-3); cursor: pointer; color: var(--text); font: inherit; font-size: var(--text-sm); }
    .row:hover { background: var(--surface-2); }
    .row.on { background: var(--brand-soft); color: var(--brand); font-weight: 650; box-shadow: inset 3px 0 0 var(--brand); }
    .row:focus-visible { outline-offset: -2px; }
    .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .count { color: var(--muted); font-size: var(--text-xs); font-variant-numeric: tabular-nums; }
    .editor { padding: var(--space-4); }
    .tabs { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; margin-bottom: var(--space-3); }
    .tabs .spacer { flex: 1; }
    .coll-name { margin: 0 var(--space-2) 0 0; font-family: var(--font-mono); font-size: var(--text-md); }
    .segmented { display: inline-flex; gap: 2px; padding: 2px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--surface-2); }
    .tab { background: transparent; border: 0; border-radius: 5px; padding: 0.3rem 0.75rem; cursor: pointer; color: var(--text); font: inherit; font-size: var(--text-sm); text-transform: capitalize; }
    .tab:hover { background: var(--surface); }
    .tab.on { background: var(--brand); color: var(--brand-text); }
    .tab.xs { padding: 0.15rem 0.55rem; font-size: var(--text-xs); }
    .field { margin-bottom: var(--space-3); }
    .field.narrow { max-width: 12rem; }
    .req { color: var(--danger); }
    .mono { font-family: var(--font-mono); font-size: var(--text-sm); }
    .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-3); }
    .run { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); margin: var(--space-1) 0 var(--space-3); }
    .kbd-hint { margin-left: auto; }
    .result-head { display: flex; justify-content: space-between; align-items: center; gap: var(--space-2); flex-wrap: wrap;
      border-top: 1px solid var(--border); padding-top: var(--space-3); margin-top: var(--space-2); font-size: var(--text-sm); }
    .table-scroll { max-height: 46vh; overflow: auto; border: 1px solid var(--border); border-radius: var(--radius-md); margin-top: var(--space-2); }
    .results { border-collapse: collapse; width: 100%; font-size: var(--text-xs); }
    .results th, .results td { border-bottom: 1px solid var(--border); border-right: 1px solid var(--border);
      padding: 0.35rem 0.55rem; text-align: left; white-space: nowrap; max-width: 22rem; overflow: hidden; text-overflow: ellipsis; }
    .results th { position: sticky; top: 0; background: var(--surface-2); color: var(--muted); font-weight: 650; z-index: 1; }
    .results tbody tr:hover td { background: var(--surface-2); }
    .results td.num { text-align: right; font-variant-numeric: tabular-nums; }
    .results .actions { white-space: nowrap; position: sticky; right: 0; background: var(--surface); }
    .results .actions-head { width: 1%; position: sticky; right: 0; z-index: 2; }
    .results .danger { color: var(--danger); }
    .results .danger:hover:not(:disabled) { background: var(--danger-soft); }
    .json { max-height: 46vh; overflow: auto; background: var(--surface-2); color: var(--text); border: 1px solid var(--border); border-radius: var(--radius-md);
      padding: var(--space-3); font-size: var(--text-xs); margin-top: var(--space-2); white-space: pre; }
    .message { color: var(--muted); font-size: var(--text-sm); margin: var(--space-1) 0; }
    .message.error { color: var(--danger); }
    .muted { color: var(--muted); } .small { font-size: var(--text-sm); } .pad { padding: var(--space-4); margin: 0; }
    .empty.pick { padding: var(--space-7) var(--space-4); }
    .scrim { position: fixed; inset: 0; background: var(--overlay); display: flex; align-items: center;
      justify-content: center; z-index: 1000; padding: var(--space-4); }
    .dialog { background: var(--surface); color: var(--text); border: 1px solid var(--border); border-radius: var(--radius-lg); box-shadow: var(--shadow-lg);
      padding: var(--space-5); width: 100%; max-width: 680px; max-height: 90vh; overflow-y: auto; }
    .dialog-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); margin-bottom: var(--space-2); }
    .dialog h2 { margin: 0; font-size: var(--text-lg); }
    .form-actions { display: flex; gap: var(--space-2); margin-top: var(--space-3); }
    .toast { position: fixed; bottom: var(--space-4); left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: var(--space-3);
      max-width: min(560px, calc(100vw - 2rem)); background: var(--danger-soft); color: var(--danger); border: 1px solid var(--danger-border);
      border-radius: var(--radius-md); box-shadow: var(--shadow-lg); padding: var(--space-2) var(--space-3); z-index: 1100; }
    .dismiss { color: inherit; padding: 0 var(--space-1); }
    @media (max-width: 900px) { .grid { grid-template-columns: 1fr; } .list { max-height: 34vh; } }
    @media (max-width: 560px) { .grid-2 { grid-template-columns: 1fr; } .kbd-hint { display: none; } }
  `],
})
export class DbConsoleComponent implements OnInit {
  private api = inject(DbConsoleService);

  readonly operations: Operation[] = ['find', 'aggregate', 'distinct'];
  readonly views: ResultView[] = ['table', 'json'];

  caps = signal<DbConsoleCapabilities | null>(null);
  collections = signal<MongoCollectionSummary[]>([]);
  collection = signal<string | null>(null);
  operation = signal<Operation>('find');
  view = signal<ResultView>('table');
  page = signal<MongoConsolePage | null>(null);
  /** Distinct values / index definitions — a flat list rather than documents. */
  values = signal<string[]>([]);
  message = signal<string | null>(null);
  error = signal<string | null>(null);
  busy = signal(false);
  /** Collections list request in flight / failed — separate from `busy`, which is a query. */
  listing = signal(false);
  listError = signal(false);
  collectionQuery = signal('');
  readonly visibleCollections = computed(() => {
    const q = this.collectionQuery().trim().toLowerCase();
    return q ? this.collections().filter(c => c.name.toLowerCase().includes(q)) : this.collections();
  });
  private readonly focus = new FocusReturn();

  /** -1 means "insert"; 0+ is the index of the row being edited; null means the dialog is closed. */
  editing = signal<number | null>(null);
  dialogError = signal<string | null>(null);
  draft = '';

  filter = '{}';
  sort = '';
  projection = '';
  pipeline = '[\n  { "$match": {} }\n]';
  field = '';
  skip = 0;
  limit = 50;

  /** The returned documents, parsed once so the table and the editor share the same objects. */
  readonly rows = computed<Record<string, unknown>[]>(() => {
    const documents = this.page()?.documents ?? [];
    return documents.map(json => {
      try { return JSON.parse(json) as Record<string, unknown>; }
      catch { return { _raw: json }; }
    });
  });

  /** Every top-level field seen in the result, `_id` first, capped so the table stays readable. */
  readonly columns = computed<string[]>(() => {
    const seen = new Set<string>();
    for (const row of this.rows()) for (const key of Object.keys(row)) seen.add(key);
    const keys = [...seen].filter(k => k !== '_id').slice(0, MAX_COLUMNS - 1);
    return seen.has('_id') ? ['_id', ...keys] : keys;
  });

  readonly prettyDocuments = computed(() =>
    this.rows().map(row => JSON.stringify(row, null, 2)).join('\n\n'));

  ngOnInit(): void {
    this.api.capabilities().subscribe({
      next: c => { this.caps.set(c); this.limit = c.defaultLimit; },
      error: () => this.error.set('Could not read the console settings.'),
    });
    this.loadCollections();
  }

  loadCollections(): void {
    this.listing.set(true);
    this.listError.set(false);
    this.api.collections().subscribe({
      next: list => { this.collections.set(list); this.listing.set(false); },
      error: () => { this.listing.set(false); this.listError.set(true); this.error.set('Could not list the collections.'); },
    });
  }

  select(name: string): void {
    this.collection.set(name);
    this.clearResults();
  }

  setOperation(op: Operation): void {
    this.operation.set(op);
    this.clearResults();
  }

  run(): void {
    const name = this.collection();
    if (!name || this.busy()) return;
    this.clearResults();
    this.busy.set(true);

    const request =
      this.operation() === 'find'
        ? this.api.find({
            collection: name,
            filter: this.filter || null,
            projection: this.projection || null,
            sort: this.sort || null,
            skip: this.skip || 0,
            limit: this.limit || null,
          })
        : this.operation() === 'aggregate'
          ? this.api.aggregate(name, this.pipeline, this.limit || null)
          : null;

    if (request) {
      request.subscribe({
        next: p => { this.busy.set(false); this.page.set(p); },
        error: (e: HttpErrorResponse) => this.failed(e),
      });
      return;
    }

    this.api.distinct(name, this.field, this.filter || null).subscribe({
      next: v => {
        this.busy.set(false);
        this.values.set(v);
        this.message.set(`${v.length} distinct value(s).`);
      },
      error: (e: HttpErrorResponse) => this.failed(e),
    });
  }

  runCount(): void {
    const name = this.collection();
    if (!name) return;
    this.busy.set(true);
    this.api.count(name, this.filter || null).subscribe({
      next: n => { this.busy.set(false); this.message.set(`${n} document(s) match.`); },
      error: (e: HttpErrorResponse) => this.failed(e),
    });
  }

  showIndexes(): void {
    const name = this.collection();
    if (!name) return;
    this.clearResults();
    this.busy.set(true);
    this.api.indexes(name).subscribe({
      next: v => { this.busy.set(false); this.values.set(v); this.message.set(`${v.length} index(es) on ${name}.`); },
      error: (e: HttpErrorResponse) => this.failed(e),
    });
  }

  /** One cell of the table: scalars as they are, anything nested as compact JSON. */
  cell(row: Record<string, unknown>, key: string): string {
    const value = row[key];
    if (value === null || value === undefined) return '';
    return typeof value === 'object' ? JSON.stringify(value) : String(value);
  }

  /** Right-align plain numbers in the table, like any spreadsheet would. */
  isNumber(row: Record<string, unknown>, key: string): boolean {
    return typeof row[key] === 'number';
  }

  /** The row's `_id` for labelling its action buttons; empty when it has none. */
  rowId(row: Record<string, unknown>): string {
    return this.idOf(row) ?? '';
  }

  // ---- Editing ----

  openInsert(): void {
    this.focus.capture();
    focusById('db-draft');
    this.editing.set(-1);
    this.dialogError.set(null);
    this.draft = '{\n  \n}';
  }

  openEdit(index: number): void {
    this.focus.capture();
    focusById('db-draft');
    this.editing.set(index);
    this.dialogError.set(null);
    this.draft = JSON.stringify(this.rows()[index], null, 2);
  }

  closeEditor(): void {
    if (this.editing() === null) return;
    this.editing.set(null);
    this.draft = '';
    this.dialogError.set(null);
    this.focus.restore();
  }

  save(): void {
    const name = this.collection();
    const index = this.editing();
    if (!name || index === null) return;

    let edited: Record<string, unknown>;
    try {
      edited = JSON.parse(this.draft);
    } catch {
      this.dialogError.set('That is not valid JSON.');
      return;
    }

    this.busy.set(true);
    if (index === -1) {
      this.api.insertOne(name, JSON.stringify(edited)).subscribe({
        next: r => { this.busy.set(false); this.closeEditor(); this.message.set(`Inserted ${r.insertedId ?? 'document'}.`); this.run(); },
        error: (e: HttpErrorResponse) => { this.busy.set(false); this.dialogError.set(this.reason(e)); },
      });
      return;
    }

    const original = this.rows()[index];
    const id = this.idOf(original);
    if (!id) {
      this.busy.set(false);
      this.dialogError.set('That document has no _id, so it cannot be edited here.');
      return;
    }

    const update = this.buildUpdate(original, edited);
    if (!update) {
      this.busy.set(false);
      this.dialogError.set('Nothing changed.');
      return;
    }

    this.api.updateOne(name, id, update).subscribe({
      next: r => {
        this.busy.set(false);
        this.closeEditor();
        this.message.set(`Updated ${r.modified} document(s).`);
        this.run();
      },
      error: (e: HttpErrorResponse) => { this.busy.set(false); this.dialogError.set(this.reason(e)); },
    });
  }

  remove(index: number): void {
    const name = this.collection();
    const id = this.idOf(this.rows()[index]);
    if (!name || !id) return;
    if (!confirm(`Delete document ${id} from ${name}? This cannot be undone.`)) return;

    this.busy.set(true);
    this.api.deleteOne(name, id).subscribe({
      next: r => { this.busy.set(false); this.message.set(`Deleted ${r.deleted} document(s).`); this.run(); },
      error: (e: HttpErrorResponse) => this.failed(e),
    });
  }

  /**
   * Turns "here is the document as I want it" into an update: `$set` for what changed, `$unset` for what
   * was removed. `_id` is left out — the API refuses to change it, and so does Mongo.
   */
  private buildUpdate(original: Record<string, unknown>, edited: Record<string, unknown>): string | null {
    const set: Record<string, unknown> = {};
    const unset: Record<string, ''> = {};

    for (const [key, value] of Object.entries(edited)) {
      if (key === '_id') continue;
      if (JSON.stringify(original[key]) !== JSON.stringify(value)) set[key] = value;
    }
    for (const key of Object.keys(original)) {
      if (key !== '_id' && !(key in edited)) unset[key] = '';
    }

    const update: Record<string, unknown> = {};
    if (Object.keys(set).length) update['$set'] = set;
    if (Object.keys(unset).length) update['$unset'] = unset;
    return Object.keys(update).length ? JSON.stringify(update) : null;
  }

  /** The document's id as the API wants it — extended JSON wraps an ObjectId as `{ "$oid": … }`. */
  private idOf(row: Record<string, unknown>): string | null {
    const id = row['_id'];
    if (id === null || id === undefined) return null;
    if (typeof id === 'object') {
      const oid = (id as Record<string, unknown>)['$oid'];
      return typeof oid === 'string' ? oid : null;
    }
    return String(id);
  }

  private clearResults(): void {
    this.page.set(null);
    this.values.set([]);
    this.message.set(null);
  }

  private failed(e: HttpErrorResponse): void {
    this.busy.set(false);
    this.error.set(this.reason(e));
  }

  /** The API explains rejected queries in words meant for whoever typed them; show that. */
  private reason(e: HttpErrorResponse): string {
    return e.error?.error ?? 'That request could not be completed.';
  }
}
