import { CommonModule } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { AnalyticsService } from '../../core/services/analytics.service';
import { EcosystemOverview, WebsiteDashboard, WebsiteOption } from '../../core/models/analytics.models';
import { LoadingStateComponent } from '../../shared/loading-state.component';

type MetricKey =
  | 'websiteStatus'
  | 'visitsLast24h'
  | 'uniqueVisitorsLast24h';

type Tab = 'ecosystem' | 'website' | 'identity';

@Component({
  selector: 'app-analytics',
  imports: [CommonModule, LoadingStateComponent],
  template: `
    <section class="analytics-page" [attr.aria-busy]="loadingWebsites() || loadingDashboard()">
      <header class="page-head">
        <div class="head-copy">
          <h1 class="page-title">Analytics</h1>
          <p class="subtitle">Traffic and health across every website. Pick a website to drill into its status and visitors.</p>
        </div>

        <div class="controls">
          <label class="field">
            <span>Website</span>
            <select
              id="website-select"
              [value]="selectedKey()"
              [disabled]="loadingWebsites() || websites().length === 0"
              (change)="onWebsiteChange($event)">
              @for (site of websites(); track site.key) {
                <option [value]="site.key" [selected]="site.key === selectedKey()">{{ site.name }}</option>
              }
            </select>
          </label>
          <button type="button" class="btn-secondary" [class.btn-spin]="loadingDashboard()"
                  [disabled]="loadingDashboard() || loadingWebsites()" [attr.aria-busy]="loadingDashboard()"
                  (click)="refresh()">Refresh</button>
        </div>
      </header>

      @if (error()) {
        <div class="banner" role="alert">
          <span class="grow">{{ error() }}</span>
          <button type="button" class="btn-sm btn-secondary" (click)="retry()">Try again</button>
        </div>
      }

      @if (loadingWebsites() && !dashboard()) {
        <app-loading-state mode="cards" [count]="3" title="Loading analytics dashboard…" subtitle="Gathering traffic and health telemetry…" />
      }

      @if (dashboard(); as d) {
        <div class="tabs" role="tablist" aria-label="Analytics views" (keydown)="onTabKey($event)">
          @for (t of tabs; track t.id) {
            <button type="button" role="tab" class="tab" [id]="'an-tab-' + t.id"
                    [attr.aria-selected]="activeTab() === t.id" [attr.aria-controls]="'an-panel'"
                    [attr.tabindex]="activeTab() === t.id ? 0 : -1"
                    [class.active]="activeTab() === t.id" (click)="selectTab(t.id)">{{ t.label }}</button>
          }
        </div>

        <div class="dashboard-body" id="an-panel" role="tabpanel" [attr.aria-labelledby]="'an-tab-' + activeTab()">
          @if (loadingDashboard()) {
            <div class="loading-overlay" role="status"><span class="spinner" aria-hidden="true"></span> Refreshing…</div>
          }

          @if (activeTab() === 'ecosystem') {
            @if (overview(); as ov) {
              <section class="cards" aria-label="Ecosystem totals">
                <div class="card stat"><h2>Total visits (24h)</h2><strong>{{ ov.totalVisits24h | number }}</strong></div>
                <div class="card stat"><h2>Unique visitors (24h)</h2><strong>{{ ov.uniqueVisitors24h | number }}</strong></div>
                <div class="card stat"><h2>Total visits (7d)</h2><strong>{{ ov.totalVisits7d | number }}</strong></div>
                <div class="card stat"><h2>Top website (7d)</h2><strong class="txt">{{ ov.topWebsiteName || '—' }}</strong></div>
              </section>

              <section class="detail-card">
                <h2 class="section-title">7-day traffic trend</h2>
                @if (ov.dailyTrend.length) {
                  <div class="chart-bars" role="list" aria-label="Visits per day, last 7 days">
                    @for (pt of ov.dailyTrend; track pt.date) {
                      <div class="bar-col" role="listitem" [attr.aria-label]="pt.date + ': ' + pt.visits + ' visits, ' + pt.uniqueVisitors + ' unique'"
                           [title]="pt.date + ': ' + pt.visits + ' visits (' + pt.uniqueVisitors + ' unique)'">
                        <span class="bar-val" aria-hidden="true">{{ pt.visits | number }}</span>
                        <div class="bar-track" aria-hidden="true">
                          <div class="bar-fill" [style.height.%]="barPercent(pt.visits, maxDailyVisits())"></div>
                        </div>
                        <span class="bar-lbl" aria-hidden="true">{{ pt.date.slice(5) }}</span>
                      </div>
                    }
                  </div>
                } @else {
                  <p class="empty sm">No visits recorded in the last 7 days.</p>
                }
              </section>

              <section class="detail-card">
                <h2 class="section-title">Traffic by website</h2>
                @if (ov.websites.length) {
                  <ul class="rank-list">
                    @for (site of ov.websites; track site.websiteKey) {
                      <li class="rank-row">
                        <div class="rank-head">
                          <button type="button" class="btn-link site-link" (click)="inspectSite(site.websiteKey)"
                                  [attr.aria-label]="'Open analytics for ' + site.name">{{ site.name }}</button>
                          <span class="num muted">{{ site.visits7d | number }} (7d) · {{ site.visits24h | number }} (24h) · {{ site.uniqueVisitors7d | number }} unique</span>
                        </div>
                        <div class="rank-track" aria-hidden="true">
                          <div class="rank-fill" [style.width.%]="barPercent(site.visits7d, maxSiteVisits())"></div>
                        </div>
                      </li>
                    }
                  </ul>
                } @else {
                  <p class="empty sm">No website traffic yet.</p>
                }
              </section>

              <section class="detail-card">
                <div class="detail-grid">
                  <div>
                    <h3>Top pages (7d)</h3>
                    @if (ov.topPages.length) {
                      <ul>
                        @for (p of ov.topPages; track p.websiteKey + p.path) {
                          <li><span class="truncate"><span class="badge neutral">{{ p.websiteKey }}</span> {{ p.path }}</span><strong class="num">{{ p.visits | number }}</strong></li>
                        }
                      </ul>
                    } @else {
                      <p class="hint">No page views yet.</p>
                    }
                  </div>
                  <div>
                    <h3>Top countries (7d)</h3>
                    @if (ov.topCountries.length) {
                      <ul>
                        @for (c of ov.topCountries; track c.country) {
                          <li><span>{{ c.country }}</span><strong class="num">{{ c.visits | number }}</strong></li>
                        }
                      </ul>
                    } @else {
                      <p class="hint">No country data yet.</p>
                    }
                  </div>
                </div>
              </section>
            } @else if (overviewError()) {
              <div class="banner" role="alert">
                <span class="grow">Unable to load the ecosystem overview.</span>
                <button type="button" class="btn-sm btn-secondary" (click)="loadOverview()">Try again</button>
              </div>
            } @else {
              <app-loading-state mode="inline" title="Loading ecosystem overview…" />
            }
          } @else if (activeTab() === 'website') {
            <section class="card site-overview">
              <div class="spread">
                <div class="stack-xs">
                  <h2>{{ d.website.name }}</h2>
                  <a [href]="d.website.url" target="_blank" rel="noopener noreferrer">{{ d.website.url }}<span class="sr-only"> (opens in a new tab)</span></a>
                </div>
                <span class="status" [class.ok]="d.status.isReachable" [class.down]="!d.status.isReachable">
                  <span class="dot" aria-hidden="true"></span>
                  {{ d.status.isReachable ? 'Reachable' : 'Unreachable' }}
                  @if (d.status.statusCode !== null) { · HTTP {{ d.status.statusCode }} }
                  @if (d.status.responseMs !== null) { · {{ d.status.responseMs }} ms }
                </span>
              </div>
              <small class="hint">Checked {{ d.status.checkedAtUtc | date: 'medium' }}</small>
            </section>

            <section class="cards" aria-label="Website metrics">
              <button type="button" class="card stat pick" [class.active]="selectedMetric() === 'websiteStatus'" [attr.aria-pressed]="selectedMetric() === 'websiteStatus'" (click)="selectMetric('websiteStatus')"><span class="lbl">Website status</span><strong [class.ok-txt]="d.status.isReachable" [class.down-txt]="!d.status.isReachable">{{ d.status.isReachable ? 'Up' : 'Down' }}</strong></button>
              <button type="button" class="card stat pick" [class.active]="selectedMetric() === 'visitsLast24h'" [attr.aria-pressed]="selectedMetric() === 'visitsLast24h'" (click)="selectMetric('visitsLast24h')"><span class="lbl">Visits (24h)</span><strong>{{ d.metrics.visitsLast24h | number }}</strong></button>
              <button type="button" class="card stat pick" [class.active]="selectedMetric() === 'uniqueVisitorsLast24h'" [attr.aria-pressed]="selectedMetric() === 'uniqueVisitorsLast24h'" (click)="selectMetric('uniqueVisitorsLast24h')"><span class="lbl">Unique visitors (24h)</span><strong>{{ d.metrics.uniqueVisitorsLast24h | number }}</strong></button>
            </section>

            <section class="detail-card" aria-live="polite">
              <h2 class="section-title">{{ detailTitle() }}</h2>
              @if (selectedMetric() === 'visitsLast24h' || selectedMetric() === 'uniqueVisitorsLast24h') {
                <div class="detail-grid">
                  <div>
                    <h3>Top countries</h3>
                    @if (d.details.topCountries.length) {
                      <ul>
                        @for (c of d.details.topCountries; track c.country) {
                          <li><span>{{ c.country }}</span><strong class="num">{{ c.visits | number }}</strong></li>
                        }
                      </ul>
                    } @else { <p class="hint">No country data in the last 24 hours.</p> }
                  </div>
                  <div>
                    <h3>Top pages</h3>
                    @if (d.details.topPages.length) {
                      <ul>
                        @for (p of d.details.topPages; track p.path) {
                          <li><span class="truncate">{{ p.path }}</span><strong class="num">{{ p.visits | number }}</strong></li>
                        }
                      </ul>
                    } @else { <p class="hint">No page views in the last 24 hours.</p> }
                  </div>
                </div>

                <h3>Recent visits</h3>
                @if (d.details.recentVisits.length) {
                  <div class="table-scroll visits">
                    <table class="tbl">
                      <caption class="sr-only">Most recent visits to {{ d.website.name }}</caption>
                      <thead>
                        <tr><th scope="col">Time</th><th scope="col">Path</th><th scope="col">Country</th><th scope="col">Referrer</th><th scope="col">Visitor</th></tr>
                      </thead>
                      <tbody>
                        @for (v of d.details.recentVisits; track v.timestamp + v.visitorKey + v.path) {
                          <tr>
                            <td class="nowrap">{{ v.timestamp | date:'short' }}</td>
                            <td class="path">{{ v.path }}</td>
                            <td>{{ v.country }}</td>
                            <td class="path">{{ v.referrer || '—' }}</td>
                            <td class="mono">{{ v.visitorKey }}</td>
                          </tr>
                        }
                      </tbody>
                    </table>
                  </div>
                } @else {
                  <p class="empty sm">No visits recorded in the last 24 hours.</p>
                }
              } @else if (selectedMetric() === 'websiteStatus') {
                <p class="hint">Availability check for {{ d.website.name }} was executed from the admin server using a direct HTTP request.</p>
              } @else {
                <p class="hint">Click Visits or Unique visitors to see geographic and page-level traffic details for this website.</p>
              }
            </section>
          } @else {
            <section class="card idp-card">
              <h2 class="section-title">Identity platform metrics</h2>
              <p class="hint">These come from the shared identity provider used by every *.keshavsingh.in app, so they're the
                same no matter which website is selected above. Select a tile to manage that area.</p>
              <div class="idp-grid">
                <button type="button" class="idp-tile" (click)="goTo('/users')"><span>Total users</span><strong>{{ d.metrics.totalUsers | number }}</strong></button>
                <button type="button" class="idp-tile" (click)="goTo('/users')"><span>Active users</span><strong>{{ d.metrics.activeUsers | number }}</strong></button>
                <button type="button" class="idp-tile" (click)="goTo('/security')"><span>Active sessions</span><strong>{{ d.metrics.activeSessions | number }}</strong></button>
                <button type="button" class="idp-tile" (click)="goTo('/notes')"><span>Notes</span><strong>{{ d.metrics.totalNotes | number }}</strong></button>
                <button type="button" class="idp-tile" (click)="goTo('/data-retention')"><span>Successful logins (24h)</span><strong>{{ d.metrics.successfulLoginsLast24h | number }}</strong></button>
                <button type="button" class="idp-tile" (click)="goTo('/data-retention')"><span>Failed logins (24h)</span><strong [class.down-txt]="d.metrics.failedLoginsLast24h > 0">{{ d.metrics.failedLoginsLast24h | number }}</strong></button>
              </div>
            </section>
          }
        </div>
      }

      @if (!loadingWebsites() && !error() && websites().length === 0) {
        <div class="card empty">
          <strong>No websites configured yet</strong>
          <span>Add website URLs in Settings to start collecting analytics.</span>
          <button type="button" class="btn-primary" (click)="goTo('/settings')">Open Settings</button>
        </div>
      }
    </section>
  `,
  styles: [`
    .analytics-page { display: grid; gap: var(--space-4); color: var(--text); }
    .page-head { display: flex; justify-content: space-between; align-items: flex-end; gap: var(--space-4); flex-wrap: wrap; }
    .head-copy { display: grid; gap: var(--space-1); max-width: 60ch; }
    .head-copy p { margin: 0; }
    .controls { display: flex; align-items: flex-end; gap: var(--space-2); }
    .controls .field { min-width: 240px; }
    .tabs { display: flex; gap: var(--space-1); border-bottom: 1px solid var(--border); overflow-x: auto; }
    .tab { padding: 0.6rem 0.9rem; border: none; background: none; color: var(--muted); font: inherit; cursor: pointer; border-bottom: 2px solid transparent; white-space: nowrap; }
    .tab:hover { color: var(--text); }
    .tab.active { color: var(--brand); border-bottom-color: var(--brand); font-weight: 600; }
    .dashboard-body { position: relative; display: grid; gap: var(--space-4); }
    .loading-overlay { position: absolute; inset: 0; z-index: 2; display: flex; align-items: center; justify-content: center; gap: var(--space-2); color: var(--muted); background: color-mix(in srgb, var(--bg) 65%, transparent); border-radius: var(--radius-lg); }
    .spinner { width: 18px; height: 18px; border: 2px solid var(--border); border-top-color: var(--brand); border-radius: 50%; animation: spin 0.7s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .site-overview { display: grid; gap: var(--space-2); }
    .stack-xs { display: grid; gap: 0.15rem; min-width: 0; }
    .stack-xs a { overflow-wrap: anywhere; }
    .status .dot { width: 0.5rem; height: 0.5rem; border-radius: 50%; background: currentColor; }
    .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: var(--space-3); }
    .stat { display: grid; gap: var(--space-1); text-align: left; }
    .stat h2, .stat .lbl { margin: 0; font-size: var(--text-sm); font-weight: 600; color: var(--muted); }
    .stat strong { font-size: var(--text-xl); color: var(--text-strong); font-variant-numeric: tabular-nums; }
    .stat strong.txt { font-size: var(--text-lg); overflow-wrap: anywhere; }
    .pick { font: inherit; cursor: pointer; transition: border-color var(--transition-fast), box-shadow var(--transition-fast); }
    .pick:hover { border-color: var(--border-strong); }
    .pick.active { border-color: var(--brand); box-shadow: 0 0 0 2px var(--brand-soft); }
    strong.ok-txt { color: var(--success); }
    strong.down-txt { color: var(--danger); }
    .idp-card { display: grid; gap: var(--space-2); }
    .idp-card .section-title, .detail-card .section-title { margin: 0; }
    .idp-card p { margin: 0; }
    .idp-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: var(--space-2); }
    .idp-tile { border: 1px solid var(--border); border-radius: var(--radius-md); padding: 0.6rem 0.7rem; display: grid; gap: 0.2rem; text-align: left; background: var(--surface-2); color: inherit; cursor: pointer; font: inherit; }
    .idp-tile:hover { border-color: var(--brand); box-shadow: 0 0 0 2px var(--brand-soft); }
    .idp-grid span { font-size: var(--text-sm); color: var(--muted); }
    .idp-grid strong { font-size: var(--text-lg); color: var(--text-strong); font-variant-numeric: tabular-nums; }
    .idp-grid strong.down-txt { color: var(--danger); }
    .detail-card { display: grid; gap: var(--space-3); }
    .detail-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: var(--space-4); }
    .detail-grid h3 { font-size: var(--text-md); margin-bottom: var(--space-2); }
    .detail-grid ul { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-1); }
    .detail-grid li { display: flex; justify-content: space-between; align-items: center; gap: var(--space-2); border-bottom: 1px dashed var(--border); padding-bottom: 0.25rem; min-width: 0; }
    .detail-card > h3 { font-size: var(--text-md); }
    .num { font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; }
    .hint { margin: 0; }
    .empty.sm { padding: var(--space-4); }
    .visits { max-height: 420px; overflow-y: auto; border: 1px solid var(--border); border-radius: var(--radius-md); }
    .visits th { position: sticky; top: 0; z-index: 1; }
    .visits td.path { max-width: 280px; overflow-wrap: anywhere; }
    .nowrap { white-space: nowrap; }
    .chart-bars { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: var(--space-2); align-items: end; padding-top: var(--space-2); }
    .bar-col { display: flex; flex-direction: column; align-items: center; gap: var(--space-1); }
    .bar-val { font-size: var(--text-xs); color: var(--muted); font-weight: 600; font-variant-numeric: tabular-nums; }
    .bar-track { width: 100%; max-width: 44px; height: 120px; background: var(--surface-2); border: 1px solid var(--border); border-radius: var(--radius-sm); display: flex; align-items: flex-end; overflow: hidden; }
    .bar-fill { width: 100%; background: var(--brand); min-height: 2px; transition: height var(--transition); }
    .bar-lbl { font-size: var(--text-xs); color: var(--muted); }
    .rank-list { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-3); }
    .rank-row { display: grid; gap: var(--space-1); }
    .rank-head { display: flex; justify-content: space-between; gap: var(--space-2); font-size: var(--text-sm); flex-wrap: wrap; }
    .site-link { font-weight: 600; text-align: left; }
    .rank-track { width: 100%; height: 8px; border-radius: var(--radius-pill); background: var(--surface-2); overflow: hidden; }
    .rank-fill { height: 100%; border-radius: var(--radius-pill); background: var(--brand); transition: width var(--transition); }
    @media (max-width: 720px) {
      .page-head, .controls { align-items: stretch; flex-direction: column; }
      .controls .field { min-width: 0; }
      .chart-bars { gap: var(--space-1); }
    }
  `]
})
export class AnalyticsComponent implements OnInit {
  private readonly analytics = inject(AnalyticsService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly websites = signal<WebsiteOption[]>([]);
  readonly dashboard = signal<WebsiteDashboard | null>(null);
  readonly overview = signal<EcosystemOverview | null>(null);
  readonly selectedKey = signal<string>('');
  readonly loadingWebsites = signal(false);
  readonly loadingDashboard = signal(false);
  readonly error = signal<string>('');
  readonly selectedMetric = signal<MetricKey>('visitsLast24h');
  readonly activeTab = signal<Tab>('ecosystem');
  readonly overviewError = signal(false);
  readonly tabs: ReadonlyArray<{ id: Tab; label: string }> = [
    { id: 'ecosystem', label: 'All websites' },
    { id: 'website', label: 'Selected website' },
    { id: 'identity', label: 'Identity platform' },
  ];

  ngOnInit(): void {
    this.loadWebsites();
    this.loadOverview();
    this.analytics.trackVisit({
      websiteKey: 'admin',
      path: window.location.pathname,
      referrer: document.referrer || undefined,
    }).subscribe({ error: () => { /* tracking should never block UI */ } });
  }

  onWebsiteChange(event: Event): void {
    const key = (event.target as HTMLSelectElement).value;
    this.selectedKey.set(key);
    this.loadDashboard(key);
  }

  refresh(): void {
    this.loadOverview();
    const key = this.selectedKey();
    if (!key) return;
    this.loadDashboard(key);
  }

  /** Re-runs whichever request failed: the website list if it never loaded, else the dashboard. */
  retry(): void {
    if (this.websites().length === 0) {
      this.loadWebsites();
      this.loadOverview();
    } else {
      this.refresh();
    }
  }

  loadOverview(): void {
    this.overviewError.set(false);
    this.analytics.getOverview().subscribe({
      next: (ov) => this.overview.set(ov),
      // Keep a previously loaded overview on screen; only surface the error when there is nothing to show.
      error: () => this.overviewError.set(true)
    });
  }

  inspectSite(key: string): void {
    this.selectedKey.set(key);
    this.activeTab.set('website');
    this.loadDashboard(key);
  }

  maxDailyVisits(): number {
    const pts = this.overview()?.dailyTrend ?? [];
    return Math.max(1, ...pts.map(p => p.visits));
  }

  maxSiteVisits(): number {
    const sites = this.overview()?.websites ?? [];
    return Math.max(1, ...sites.map(s => s.visits7d));
  }

  barPercent(value: number, max: number): number {
    if (!max || value <= 0) return 0;
    return Math.max(4, Math.round((value / max) * 100));
  }

  private loadWebsites(): void {
    this.loadingWebsites.set(true);
    this.error.set('');
    this.analytics.getWebsites().subscribe({
      next: (websites) => {
        this.websites.set(websites);
        this.loadingWebsites.set(false);

        if (websites.length === 0) {
          this.dashboard.set(null);
          this.selectedKey.set('');
          return;
        }

        // A Websites-page drill-through link (`?app=key`) wins over the usual default-website pick.
        const requested = this.route.snapshot.queryParamMap.get('app');
        const preferred = (requested && websites.find(w => w.key === requested)) || this.pickDefaultWebsite(websites);
        this.selectedKey.set(preferred.key);
        this.loadDashboard(preferred.key);
      },
      error: () => {
        this.loadingWebsites.set(false);
        this.error.set('Unable to load websites.');
      }
    });
  }

  private loadDashboard(websiteKey: string): void {
    this.loadingDashboard.set(true);
    this.error.set('');
    this.analytics.getDashboard(websiteKey).subscribe({
      next: (dashboard) => {
        this.dashboard.set(dashboard);
        this.selectedMetric.set('visitsLast24h');
        this.loadingDashboard.set(false);
      },
      error: () => {
        this.loadingDashboard.set(false);
        this.dashboard.set(null);
        this.error.set('Unable to load analytics for the selected website.');
      }
    });
  }

  private pickDefaultWebsite(websites: WebsiteOption[]): WebsiteOption {
    if (this.auth.hasRole('Admin')) {
      const adminSite = websites.find((w) => w.key === 'admin');
      if (adminSite) return adminSite;
    }
    return websites[0];
  }

  selectMetric(metric: MetricKey): void {
    this.selectedMetric.set(metric);
  }

  selectTab(tab: Tab): void {
    this.activeTab.set(tab);
  }

  /** WAI-ARIA tabs pattern: arrows/Home/End move between tabs and move focus with the selection. */
  onTabKey(event: KeyboardEvent): void {
    const ids = this.tabs.map(t => t.id);
    const i = ids.indexOf(this.activeTab());
    let next = -1;
    if (event.key === 'ArrowRight') next = (i + 1) % ids.length;
    else if (event.key === 'ArrowLeft') next = (i - 1 + ids.length) % ids.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = ids.length - 1;
    if (next < 0) return;
    event.preventDefault();
    this.selectTab(ids[next]);
    document.getElementById('an-tab-' + ids[next])?.focus();
  }

  goTo(route: string): void {
    this.router.navigateByUrl(route);
  }

  detailTitle(): string {
    switch (this.selectedMetric()) {
      case 'visitsLast24h': return 'Visit breakdown (24h)';
      case 'uniqueVisitorsLast24h': return 'Unique visitors breakdown (24h)';
      case 'websiteStatus': return 'Website availability';
      default: return 'Metric details';
    }
  }
}
