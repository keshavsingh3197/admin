import { Component, OnInit, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { ConfigService } from '../../core/services/config.service';
import { I18nService } from '../../core/services/i18n.service';
import { TranslatePipe } from '../../core/pipes/translate.pipe';

/**
 * The launcher: the home of the identity provider. Signed in once here, every linked app is
 * reachable without a second login (external links open the sibling *.keshavsingh.in sites,
 * which silently pick up the shared SSO session).
 */
@Component({
  selector: 'app-dashboard',
  imports: [RouterLink, TranslatePipe],
  template: `
    <div class="dashboard">
      <h1>{{ (firstName() ? i18n.t('admin.dashboard.welcomeNamed', { name: firstName() }) : i18n.t('admin.dashboard.welcome')) }} <span aria-hidden="true">👋</span></h1>
      <p class="subtitle">{{ 'admin.dashboard.subtitle' | t }}</p>

      <div class="cards">
        @if (hasAdminAccess()) {
          <a class="card" routerLink="/analytics">
            <span class="card-icon" aria-hidden="true">📊</span>
            <h2>{{ 'admin.nav.analytics' | t }}</h2>
            <p>{{ 'admin.dashboard.analytics.desc' | t }}</p>
          </a>
        }

        <a class="card" routerLink="/notes">
          <span class="card-icon" aria-hidden="true">📝</span>
          <h2>{{ 'admin.nav.notes' | t }}</h2>
          <p>{{ 'admin.dashboard.notes.desc' | t }}</p>
        </a>

        <a class="card" routerLink="/inbox">
          <span class="card-icon" aria-hidden="true">💬</span>
          <h2>{{ 'admin.nav.inbox' | t }}</h2>
          <p>{{ 'admin.dashboard.inbox.desc' | t }}</p>
        </a>

        <a class="card" routerLink="/files">
          <span class="card-icon" aria-hidden="true">🗂️</span>
          <h2>{{ 'admin.dashboard.documents' | t }}</h2>
          <p>{{ 'admin.dashboard.documents.desc' | t }}</p>
        </a>

        <a class="card" routerLink="/finance">
          <span class="card-icon" aria-hidden="true">💰</span>
          <h2>{{ 'admin.nav.finance' | t }}</h2>
          <p>{{ 'admin.dashboard.finance.desc' | t }}</p>
        </a>

        @if (blogAdminUrl()) {
          <a class="card" [href]="blogAdminUrl()" target="_blank" rel="noopener">
            <span class="card-icon" aria-hidden="true">✍️</span>
            <h2>{{ 'admin.dashboard.blogAdmin' | t }} <span class="ext" aria-hidden="true">↗</span></h2>
            <p>{{ 'admin.dashboard.blogAdmin.desc' | t }}</p>
          </a>
        }

        @if (blogUrl()) {
          <a class="card" [href]="blogUrl()" target="_blank" rel="noopener">
            <span class="card-icon" aria-hidden="true">🌐</span>
            <h2>{{ 'admin.dashboard.blog' | t }} <span class="ext" aria-hidden="true">↗</span></h2>
            <p>{{ 'admin.dashboard.blog.desc' | t }}</p>
          </a>
        }
      </div>
    </div>
  `,
  styles: [`
    /* The shell's .app-main already pads the page; this only spaces the header from the grid. */
    .dashboard { display: grid; gap: var(--space-2); }
    .subtitle { margin: 0 0 var(--space-5); }
    /* A fluid grid instead of a fixed-width flex row: tiles fill the line on a wide screen and
       stack two-up (then one-up) on a phone without leaving a ragged right edge. */
    .cards { display: grid; gap: var(--space-4); grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); }
    .card {
      display: flex; flex-direction: column; align-items: flex-start; gap: var(--space-2);
      padding: var(--space-5); color: inherit; text-decoration: none;
      transition: box-shadow var(--transition), transform var(--transition), border-color var(--transition);
    }
    .card:hover, .card:focus-visible {
      text-decoration: none; border-color: var(--brand-border); box-shadow: var(--shadow-md);
      transform: translateY(-2px);
    }
    .card-icon {
      display: grid; place-items: center; width: 2.75rem; height: 2.75rem;
      border-radius: var(--radius-md); background: var(--brand-soft); font-size: 1.4rem;
    }
    h2 { margin: var(--space-1) 0 0; font-size: var(--text-md); font-weight: 650; }
    .ext { color: var(--faint); font-size: var(--text-sm); font-weight: 500; }
    p { margin: 0; color: var(--muted); font-size: var(--text-sm); }
    @media (max-width: 480px) { .cards { grid-template-columns: 1fr 1fr; gap: var(--space-3); } .card { padding: var(--space-4); } }
  `]
})
export class DashboardComponent implements OnInit {
  private auth = inject(AuthService);
  private config = inject(ConfigService);
  protected readonly i18n = inject(I18nService);

  // Launcher targets come from the IdP's central config (GET /api/config), not a hard-coded env.
  readonly blogUrl = computed(() => this.config.config()?.blogUrl ?? '');
  readonly blogAdminUrl = computed(() => this.config.config()?.blogAdminUrl ?? '');

  ngOnInit(): void {
    if (!this.config.config()) this.config.load().subscribe({ error: () => { /* links stay hidden */ } });
  }

  firstName(): string {
    return this.auth.user()?.displayName?.split(' ')[0] ?? '';
  }

  hasAdminAccess(): boolean {
    return this.auth.hasRole('Admin');
  }
}
