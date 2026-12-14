import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, of } from 'rxjs';
import { catchError, debounceTime, distinctUntilChanged, map, switchMap } from 'rxjs/operators';
import { RbacService } from '../../core/services/rbac.service';
import { SearchResult } from '../../core/models/rbac.models';

/** Minimum query length the API is asked about — shorter queries match too much to be useful. */
const MIN_QUERY = 2;

const FAILED = 'The search service did not respond. Check your connection and try again.';

/** What a single search round trip produced: results, or a message explaining why there are none. */
type SearchOutcome = { query: string; results: SearchResult[]; error: string | null };

/**
 * Global search across notes, users, websites, roles and groups, with click-to-visit navigation.
 *
 * <para>The query lives in the URL (`?q=`) so a search can be bookmarked, shared, reloaded and reached
 * from the command palette's "search everything" row. Results are grouped by type so a page of mixed
 * hits scans as sections instead of one undifferentiated list.</para>
 */
@Component({
  selector: 'app-search',
  imports: [FormsModule, RouterLink],
  template: `
    <div class="wrap">
      <header class="page-header">
        <div>
          <h1>Search</h1>
          <p class="page-desc">Find notes, users, websites, roles and groups you have access to.</p>
        </div>
      </header>

      <form class="search-box" role="search" (submit)="$event.preventDefault(); runNow()">
        <label for="global-search" class="sr-only">Search notes, users, websites, roles, groups</label>
        <span class="search-ico" aria-hidden="true">🔍</span>
        <input
          id="global-search"
          class="input"
          type="search"
          placeholder="Search notes, users, websites, roles, groups…"
          autocomplete="off"
          spellcheck="false"
          [(ngModel)]="query"
          name="q"
          (ngModelChange)="onQueryChange($event)"
          aria-describedby="search-status"
          autofocus
        />
        @if (loading()) { <span class="spinner" aria-hidden="true"></span> }
      </form>

      <!-- One live region for every state change, so a screen reader hears "3 results" without the
           visible layout having to change shape. -->
      <p id="search-status" class="status-line" role="status" aria-live="polite">{{ statusText() }}</p>

      @if (error(); as message) {
        <div class="error-state" role="alert">
          <span class="state-icon" aria-hidden="true">⚠️</span>
          <p class="state-title">Search failed</p>
          <p>{{ message }}</p>
          <button type="button" class="btn-secondary" (click)="runNow()">Try again</button>
        </div>
      } @else if (loading() && !results().length) {
        <ul class="results" aria-hidden="true">
          @for (i of placeholders; track i) { <li class="result skeleton-row"><span class="skeleton"></span></li> }
        </ul>
      } @else if (trimmed().length >= minQuery && !results().length) {
        <div class="empty-state">
          <span class="state-icon" aria-hidden="true">🔎</span>
          <p class="state-title">No results for “{{ trimmed() }}”</p>
          <p>Check the spelling, try a shorter word, or search by email or username.</p>
        </div>
      } @else if (!trimmed().length) {
        <div class="empty-state">
          <span class="state-icon" aria-hidden="true">⌨️</span>
          <p class="state-title">Start typing to search</p>
          <p>Tip: press <kbd>Ctrl</kbd> <kbd>K</kbd> anywhere to jump to a page or a record.</p>
        </div>
      } @else {
        @for (group of grouped(); track group.type; let g = $index) {
          <section class="group" [attr.aria-labelledby]="'search-grp-' + g">
            <h2 class="group-title" [id]="'search-grp-' + g">
              {{ group.type }} <span class="count-pill">{{ group.items.length }}</span>
            </h2>
            <ul class="results">
              @for (r of group.items; track r.type + r.id) {
                <li>
                  <a class="result" [routerLink]="pathOf(r.route)" [queryParams]="queryOf(r.route)">
                    <span class="title">{{ r.title }}</span>
                    @if (r.subtitle) { <span class="subtitle">{{ r.subtitle }}</span> }
                    <span class="visit" aria-hidden="true">→</span>
                  </a>
                </li>
              }
            </ul>
          </section>
        }
      }
    </div>
  `,
  styles: [`
    .wrap { max-width: 760px; margin: 0 auto; }
    .page-header { margin-bottom: var(--space-4); }

    .search-box { position: relative; display: flex; align-items: center; }
    .search-ico { position: absolute; left: 0.8rem; color: var(--faint); pointer-events: none; }
    .search-box .input { padding: 0.7rem 2.6rem 0.7rem 2.4rem; font-size: var(--text-md); }
    .search-box .spinner { position: absolute; right: 0.85rem; }

    .status-line { min-height: 1.25rem; margin: var(--space-2) 0 var(--space-3); color: var(--muted); font-size: var(--text-sm); }

    .group + .group { margin-top: var(--space-5); }
    .group-title {
      display: flex; align-items: center; gap: var(--space-2);
      margin-bottom: var(--space-2);
      color: var(--muted); font-size: var(--text-xs); font-weight: 700;
      letter-spacing: 0.05em; text-transform: uppercase;
    }

    .results { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-2); }
    .result {
      display: flex; align-items: center; gap: var(--space-3);
      min-height: 2.75rem; padding: 0.7rem 0.9rem;
      background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-md);
      color: inherit; text-decoration: none;
      transition: border-color var(--transition-fast), box-shadow var(--transition-fast);
    }
    .result:hover, .result:focus-visible { border-color: var(--brand-border); box-shadow: var(--shadow-sm); text-decoration: none; }
    .result:hover .visit, .result:focus-visible .visit { transform: translateX(2px); color: var(--brand); }
    .title { font-weight: 600; color: var(--text-strong); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .subtitle { flex: 1; min-width: 0; color: var(--muted); font-size: var(--text-sm); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .visit { margin-left: auto; color: var(--faint); flex-shrink: 0; transition: transform var(--transition-fast), color var(--transition-fast); }

    .skeleton-row { padding: 0.9rem; }
    .skeleton-row .skeleton { display: block; height: 14px; width: 55%; }

    @media (max-width: 560px) {
      .result { flex-wrap: wrap; row-gap: 2px; }
      .subtitle { flex-basis: 100%; order: 3; }
    }
  `]
})
export class SearchComponent {
  private api = inject(RbacService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private destroyRef = inject(DestroyRef);
  private query$ = new Subject<string>();

  readonly minQuery = MIN_QUERY;
  readonly placeholders = [0, 1, 2];
  /** The last `q` this page wrote to the URL itself. */
  private lastSynced: string | null = null;

  query = '';
  /** Mirrors `query` as a signal so the template's computed states stay in sync. */
  private readonly querySig = signal('');
  readonly trimmed = computed(() => this.querySig().trim());

  readonly results = signal<SearchResult[]>([]);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);

  /** Results bucketed by type, in the order the API first returned each type. */
  readonly grouped = computed(() => {
    const groups = new Map<string, SearchResult[]>();
    for (const r of this.results()) {
      const list = groups.get(r.type) ?? [];
      list.push(r);
      groups.set(r.type, list);
    }
    return Array.from(groups, ([type, items]) => ({ type, items }));
  });

  readonly statusText = computed(() => {
    const q = this.trimmed();
    if (!q) return '';
    if (q.length < MIN_QUERY) return `Keep typing… (at least ${MIN_QUERY} characters)`;
    if (this.loading()) return 'Searching…';
    if (this.error()) return '';
    const n = this.results().length;
    return n === 1 ? '1 result' : `${n} results`;
  });

  constructor() {
    this.query$.pipe(
      debounceTime(250),
      distinctUntilChanged(),
      switchMap(q => {
        if (q.length < MIN_QUERY) return of<SearchOutcome>({ query: q, results: [], error: null });
        this.loading.set(true);
        // The error is caught INSIDE the switchMap so one failed request does not complete the
        // stream — previously a single 500 left the box dead until the page was reloaded.
        return this.api.search(q).pipe(
          map((res): SearchOutcome => ({ query: q, results: res?.results ?? [], error: null })),
          catchError((err: HttpErrorResponse) => of<SearchOutcome>({ query: q, results: [], error: this.messageFrom(err) })),
        );
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(outcome => {
      this.loading.set(false);
      this.error.set(outcome.error);
      this.results.set(outcome.results);
      this.syncUrl(outcome.query);
    });

    // Seed from ?q= — the palette's hand-off, a bookmark, or a reload. Subscribed rather than read
    // once, because the palette can hand off a new query while this page is already open.
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      const q = params.get('q') ?? '';
      // Ignore the echo of our own syncUrl() — the user may have typed on since it was sent.
      if (q === this.lastSynced || q.trim() === this.query.trim()) return;
      this.query = q;
      this.onQueryChange(q);
    });
  }

  onQueryChange(q: string): void {
    this.querySig.set(q);
    if (q.trim().length < MIN_QUERY) { this.results.set([]); this.error.set(null); }
    this.query$.next(q.trim());
  }

  /** Enter / "Try again": run the current query immediately, even if it has not changed. */
  runNow(): void {
    const q = this.query.trim();
    if (q.length < MIN_QUERY) return;
    this.loading.set(true);
    this.error.set(null);
    this.api.search(q).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: res => { this.loading.set(false); this.results.set(res?.results ?? []); this.syncUrl(q); },
      error: (err: HttpErrorResponse) => {
        this.loading.set(false);
        this.results.set([]);
        this.error.set(this.messageFrom(err));
      },
    });
  }

  /** Path part of a result route, for `routerLink` (which would otherwise encode the `?`). */
  pathOf(route: string): string {
    return route.split('?')[0] || '/';
  }

  queryOf(route: string): Record<string, string> | null {
    const qs = route.split('?')[1];
    return qs ? Object.fromEntries(new URLSearchParams(qs)) : null;
  }

  private messageFrom(err: HttpErrorResponse): string {
    return typeof err?.error?.error === 'string' ? err.error.error : FAILED;
  }

  /** Keep `?q=` in step with the box without adding a history entry per keystroke. */
  private syncUrl(q: string): void {
    const current = this.route.snapshot.queryParamMap.get('q') ?? '';
    if (current === q) return;
    this.lastSynced = q;
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { q: q || null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
}
