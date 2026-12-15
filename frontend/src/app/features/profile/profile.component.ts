import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { AvatarComponent } from '../../shared/avatar.component';
import { I18nService } from '../../core/services/i18n.service';

/**
 * The self-service account area: one page instead of three separate nav entries (Profile info,
 * Security & 2FA, Active sessions used to each be their own top-level route). Same shell pattern as
 * Inbox — a segmented switch over the tabs, each tab still its own routed component underneath.
 */
@Component({
  selector: 'app-profile',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, RouterLinkActive, RouterOutlet, AvatarComponent],
  template: `
    <div class="profile">
      <header class="head">
        @if (auth.user(); as user) {
          <app-avatar [userId]="user.id" [displayName]="user.displayName" [hasAvatar]="!!user.hasAvatar" [size]="56" />
          <div class="who">
            <h1>{{ user.displayName }}</h1>
            <p class="muted truncate">{{ user.email }}</p>
          </div>
        } @else {
          <span class="skeleton avatar-ph" aria-hidden="true"></span>
          <div class="who">
            <h1>{{ i18n.t('admin.nav.profile') }}</h1>
          </div>
        }
      </header>

      <!-- Route-backed tabs: real links (so each section has a URL and survives reload), marked with
           aria-current rather than a tablist, because activating one navigates. -->
      <nav class="tabs" [attr.aria-label]="i18n.t('admin.profile.sections')">
        <div class="segmented">
          <a routerLink="info" routerLinkActive="on" ariaCurrentWhenActive="page"><span aria-hidden="true">🙂</span> {{ i18n.t('admin.profile.tab.info') }}</a>
          <a routerLink="security" routerLinkActive="on" ariaCurrentWhenActive="page"><span aria-hidden="true">🔐</span> {{ i18n.t('admin.profile.tab.security') }}</a>
          <a routerLink="sessions" routerLinkActive="on" ariaCurrentWhenActive="page"><span aria-hidden="true">▣</span> {{ i18n.t('admin.profile.tab.sessions') }}</a>
        </div>
      </nav>

      <div class="body"><router-outlet /></div>
    </div>
  `,
  styles: [`
    .profile { max-width: 900px; margin: 0 auto; }
    .head { display: flex; align-items: center; gap: var(--space-4); margin-bottom: var(--space-4); min-width: 0; }
    .who { min-width: 0; }
    .head h1 { margin: 0; font-size: var(--text-xl); }
    .muted { color: var(--muted); margin: var(--space-1) 0 0; font-size: var(--text-base); }
    .avatar-ph { width: 56px; height: 56px; border-radius: 50%; flex: none; }
    .tabs { padding-bottom: var(--space-4); margin-bottom: var(--space-5); border-bottom: 1px solid var(--border); }
    @media (max-width: 560px) {
      .tabs .segmented { display: flex; width: 100%; }
      .tabs .segmented > a { flex: 1 1 auto; justify-content: center; }
    }
  `],
})
export class ProfileComponent {
  protected readonly auth = inject(AuthService);
  protected readonly i18n = inject(I18nService);
}
