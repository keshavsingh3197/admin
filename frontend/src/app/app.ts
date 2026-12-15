import { Component, DestroyRef, ElementRef, HostListener, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { RouterOutlet, RouterLink, RouterLinkActive, Router } from '@angular/router';
import { NavigationCancel, NavigationEnd, NavigationError } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription, filter, timer } from 'rxjs';
import { AuthService } from './core/services/auth.service';
import { AccountRequestsService } from './core/services/account-requests.service';
import { ContactInboxService } from './core/services/contact.service';
import { VisitorChatService } from './core/services/visitor-chat.service';
import { AnalyticsService } from './core/services/analytics.service';
import { ChatService } from './core/services/chat.service';
import { CallService } from './core/services/call.service';
import { ConfigService } from './core/services/config.service';
import { I18nService } from './core/services/i18n.service';
import { RbacService } from './core/services/rbac.service';
import { CONFIG_KEYS } from './core/models/config.models';
import { CallOverlayComponent } from './features/messages/call-overlay.component';
import { MeetingReminderComponent } from './features/meetings/meeting-reminder.component';
import { AvatarComponent } from './shared/avatar.component';
import { CommandPaletteComponent } from './shared/command-palette.component';
import { GlobalLoaderComponent } from './shared/global-loader.component';
import { LanguagePickerComponent } from './shared/language-picker.component';
import { NAV_GROUPS, NavBadgeSource, NavGroup, NavLink } from './core/models/navigation';

/** How often the sidebar's pending-work badges refresh. Light on purpose: they are hints. */
const NAV_BADGE_POLL_MS = 60_000;

/**
 * The application shell: a grouped sidebar, a context topbar, and the routed page.
 *
 * <para>It was a horizontal header until the app outgrew it. With 27 feature areas, six fitted on
 * the bar and the other twelve lived behind a single "Manage" dropdown — so over half the product
 * was two clicks deep and invisible until you went looking. A vertical sidebar has room to show
 * every page the user can reach, grouped by what it is for, and {@link NAV_GROUPS} is the one place
 * that grouping is declared.</para>
 */
@Component({
  selector: 'app-root',
  imports: [
    RouterOutlet, RouterLink, RouterLinkActive,
    CallOverlayComponent, MeetingReminderComponent, AvatarComponent, CommandPaletteComponent, GlobalLoaderComponent,
    LanguagePickerComponent,
  ],
  templateUrl: './app.html',
  styleUrl: './app.css'
})
export class App {
  protected readonly auth = inject(AuthService);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);
  private analytics = inject(AnalyticsService);
  private chat = inject(ChatService);
  // Injected so the call service is alive shell-wide and can ring on any page, not just Messages.
  private calls = inject(CallService);
  protected readonly config = inject(ConfigService);
  protected readonly i18n = inject(I18nService);
  private rbac = inject(RbacService);
  private accountRequests = inject(AccountRequestsService);
  private contactInbox = inject(ContactInboxService);
  private visitorChat = inject(VisitorChatService);
  protected readonly keys = CONFIG_KEYS;

  /** Pending account requests, for the sidebar badge (Admin only; 0 when unknown). */
  private readonly pendingAccountRequests = signal(0);
  /** Visitors waiting for a reply, for the Inbox badge (Admin only; 0 when unknown). */
  private readonly waitingVisitors = signal(0);
  /** Unread contact-form messages, for the Inbox badge (Admin only; 0 when unknown). */
  private readonly unreadContact = signal(0);
  private badgePoll: Subscription | null = null;

  /** This user's `page.*` grants (see PermissionCatalog) — Admin role sees everything regardless. */
  readonly pagePermissions = signal<string[]>([]);
  /** True once the permissions fetch for the current identity has settled (success or failure) — so
   *  the "no access to this app" screen never flashes for a legitimate user still loading. */
  readonly permissionsLoaded = signal(false);
  /** Set from `?denied=<page.key>`, left by `pagePermissionGuard` when it turns back a nav attempt. */
  private readonly accessDeniedKey = signal<string | null>(null);
  /** The denied page's label in the current language — recomputed on a language switch. */
  readonly accessDeniedMessage = computed(() => {
    const key = this.accessDeniedKey();
    return key ? this.labelForPermission(key) : null;
  });
  /** Current URL, tracked so the topbar can name the page and the palette can highlight it. */
  private readonly currentUrl = signal('/');

  /**
   * A signed-in identity with the Admin role, or at least one granted `page.*` key, has SOME reason to
   * be in this app. Everyone else — someone who only has a role/grant on another *.keshavsingh.in site
   * — is signed in (SSO is shared by design) but has no business inside the admin console itself, so
   * they see a plain "no access" screen instead of a launcher with every link hidden.
   */
  readonly hasAppAccess = computed(() =>
    this.auth.hasRole('Admin') || this.pagePermissions().length > 0);

  /**
   * The nav, filtered to what this identity can actually open, with any group left empty dropped.
   * Filtering here (rather than rendering a link that 403s) is the same rule the route guards apply
   * server-side — this is presentation of that decision, never the decision itself.
   */
  readonly visibleGroups = computed<NavGroup[]>(() => {
    const isAdmin = this.auth.hasRole('Admin');
    const granted = this.pagePermissions();
    // Both gates, in the order the router applies them: an Admin-only route is Admin-only whatever
    // page grants the identity holds, and a granted route needs its key. A link with neither is
    // open to anyone signed in.
    const allowed = (link: NavLink) =>
      isAdmin || (!link.adminOnly && (!link.permissionKey || granted.includes(link.permissionKey)));
    return NAV_GROUPS
      .map(group => ({ ...group, links: group.links.filter(allowed) }))
      .filter(group => group.links.length > 0);
  });

  /** Flattened, for the command palette and for naming the current page. */
  readonly visibleLinks = computed<NavLink[]>(() => this.visibleGroups().flatMap(g => g.links));

  /** The active page's label, shown in the topbar so the page always announces itself. */
  readonly currentPageLabel = computed(() => {
    const url = this.currentUrl().split('?')[0];
    // Longest matching path wins, so /finance/accounts resolves to Finance and not to /.
    const match = this.visibleLinks()
      .filter(link => url === link.path || url.startsWith(link.path + '/'))
      .sort((a, b) => b.path.length - a.path.length)[0];
    return match ? this.i18n.t(match.labelKey) : this.i18n.t('admin.nav.dashboard');
  });

  /** Mobile drawer. Distinct from `sidebarCollapsed`, which is the desktop rail. */
  readonly navOpen = signal(false);
  readonly accountOpen = signal(false);
  readonly paletteOpen = signal(false);
  readonly sidebarCollapsed = signal(localStorage.getItem('admin.sidebar') === 'collapsed');
  readonly theme = signal<'light' | 'dark' | 'brand'>(this.detectInitialTheme());

  /** Focus-return targets: closing a popup with Esc puts focus back on the control that opened it,
   *  instead of dropping it on <body> where a keyboard user has to Tab from the top again. */
  private readonly navToggleRef = viewChild<ElementRef<HTMLButtonElement>>('navToggle');
  private readonly accountTriggerRef = viewChild<ElementRef<HTMLButtonElement>>('accountTrigger');
  private readonly brandLinkRef = viewChild<ElementRef<HTMLAnchorElement>>('brandLink');

  constructor() {
    // Central config first (it holds the i18n persistence key and poll interval), then the strings.
    // Both fail soft: a config outage leaves the shell rendering its fallback glyphs and key names
    // rather than a blank page.
    this.config.load().subscribe(() => this.i18n.init(['common', 'admin', 'brand']).subscribe());

    effect(() => {
      const nextTheme = this.theme();
      document.body.dataset['theme'] = nextTheme;
      localStorage.setItem('admin.theme', nextTheme);
    });

    // The browser tab names the page. Screen readers announce the title on navigation, and a row of
    // identical "Admin" tabs is useless — so the title follows the same label the topbar shows.
    effect(() => {
      const page = this.currentPageLabel();
      const brand = this.brandName();
      document.title = page && page !== brand ? `${page} · ${brand}` : brand;
    });

    effect(() => {
      localStorage.setItem('admin.sidebar', this.sidebarCollapsed() ? 'collapsed' : 'expanded');
    });

    // Hold the chat hub open for the whole session (not just the Messages page) so incoming
    // messages, calls and meeting reminders arrive wherever the user is. Both calls are idempotent.
    effect(() => {
      if (this.auth.isAuthenticated()) void this.chat.connect();
      else void this.chat.disconnect();
    });

    // Which nav items to show — hides a page a non-Admin has no grant for, rather than showing a
    // link that 403s. Re-fetched whenever the signed-in identity changes (login/logout/switch).
    effect(() => {
      if (!this.auth.isAuthenticated()) { this.pagePermissions.set([]); this.permissionsLoaded.set(false); return; }
      this.rbac.me().subscribe({
        next: access => { this.pagePermissions.set(access.adminPermissions); this.permissionsLoaded.set(true); },
        error: () => { this.pagePermissions.set([]); this.permissionsLoaded.set(true); },
      });
    });

    // Pending-work badges: Admins only, polled on sign-in and then every minute while the tab is
    // visible. Stops on sign-out and when the shell is destroyed. Failures are silent — a missing
    // badge is not worth an error banner.
    effect(() => {
      const admin = this.auth.isAuthenticated() && this.auth.hasRole('Admin');
      untracked(() => (admin ? this.startBadgePolling() : this.stopBadgePolling()));
    });
    this.destroyRef.onDestroy(() => this.stopBadgePolling());

    this.router.events
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => {
        if (
          event instanceof NavigationEnd ||
          event instanceof NavigationCancel ||
          event instanceof NavigationError
        ) {
          this.navOpen.set(false);
          this.accountOpen.set(false);
        }

        // Track this admin app itself as a website in Analytics, same as the external sites.
        if (event instanceof NavigationEnd) {
          this.currentUrl.set(event.urlAfterRedirects);
          this.analytics
            .trackVisit({ websiteKey: 'admin', path: event.urlAfterRedirects })
            .subscribe({ error: () => {} });

          const denied = this.router.parseUrl(event.urlAfterRedirects).queryParamMap.get('denied');
          this.accessDeniedKey.set(denied);
        }
      });
  }

  logout(): void {
    // AuthService clears the in-memory session on success AND on failure, so route to /login either
    // way — otherwise a failed server call leaves the user on a protected page with no identity.
    const toLogin = () => void this.router.navigate(['/login']);
    this.auth.logout().subscribe({ next: toLogin, error: toLogin });
  }

  /** The pending-work count to show next to a sidebar link, or 0 for none. Admin only. */
  badgeCount(link: NavLink): number {
    if (!link.badge || !this.auth.hasRole('Admin')) return 0;
    return this.badgeValue(link.badge);
  }

  private badgeValue(source: NavBadgeSource): number {
    switch (source) {
      case 'accountRequests': return this.pendingAccountRequests();
      case 'inbox': return this.waitingVisitors() + this.unreadContact();
    }
  }

  private startBadgePolling(): void {
    if (this.badgePoll) return;
    this.badgePoll = timer(0, NAV_BADGE_POLL_MS)
      .pipe(filter(() => typeof document === 'undefined' || !document.hidden))
      .subscribe(() => this.refreshBadges());
  }

  private stopBadgePolling(): void {
    this.badgePoll?.unsubscribe();
    this.badgePoll = null;
    this.pendingAccountRequests.set(0);
    this.waitingVisitors.set(0);
    this.unreadContact.set(0);
  }

  private refreshBadges(): void {
    this.accountRequests.summary({ silent: true }).subscribe({
      next: s => this.pendingAccountRequests.set(s.pending),
      error: () => {},
    });
    this.visitorChat.summary({ silent: true }).subscribe({
      next: s => this.waitingVisitors.set(s.waiting),
      error: () => {},
    });
    this.contactInbox.summary({ silent: true }).subscribe({
      next: s => this.unreadContact.set(s.unread),
      error: () => {},
    });
  }

  /**
   * The configured glyph for a UI slot, falling back to the one compiled in. Icons live in the config
   * registry so they can be changed at runtime; `fallback` is only what shows before the config
   * arrives (or if it never does).
   */
  icon(key: string, fallback: string): string {
    return this.config.icon(key, fallback);
  }

  /** The brand label — a configured value that is itself a translation key. */
  brandName(): string {
    return this.i18n.configText(CONFIG_KEYS.brandName, this.i18n.t('admin.shell.brand'));
  }

  /**
   * A section heading. `I18nService.t` already falls back to the built-in Hindi/English text before the
   * catalogue loads; the compiled-in English `fallback` is the last resort for a key known to neither,
   * so the sidebar never prints "admin.nav.group.workspace".
   */
  groupLabel(group: NavGroup): string {
    const text = this.i18n.t(group.labelKey);
    return text === group.labelKey ? group.fallback : text;
  }

  /** A link label, with the same fallback order as {@link groupLabel}. */
  linkLabel(link: NavLink): string {
    const text = this.i18n.t(link.labelKey);
    return (text === link.labelKey && link.fallback) ? link.fallback : text;
  }

  /**
   * A human label for a denied `page.*` key, for the access-denied banner. `?denied=` is
   * attacker-controllable, so free text is never echoed: an unknown value that is not a plain
   * `page.*` key gets a generic label (content-spoofing guard).
   */
  private labelForPermission(permissionKey: string): string {
    const link = NAV_GROUPS.flatMap(g => g.links).find(l => l.permissionKey === permissionKey);
    if (link) return this.linkLabel(link);
    return /^page\.[A-Za-z]{1,40}$/.test(permissionKey)
      ? permissionKey
      : this.i18n.t('admin.shell.thisPage');
  }

  dismissAccessDenied(): void {
    this.accessDeniedKey.set(null);
  }

  toggleNav(): void {
    this.navOpen.update((open) => !open);
    // Opening the drawer moves focus into it, so the next Tab walks the nav rather than the page
    // hidden behind the backdrop. Deferred one tick: the drawer is `visibility: hidden` until the
    // class lands, and a hidden element cannot take focus.
    if (this.navOpen()) setTimeout(() => this.brandLinkRef()?.nativeElement.focus());
  }

  /** @param returnFocus true when the drawer was dismissed (backdrop/Esc) rather than navigated from. */
  closeNav(returnFocus = false): void {
    const wasOpen = this.navOpen();
    this.navOpen.set(false);
    if (returnFocus && wasOpen) this.navToggleRef()?.nativeElement.focus();
  }

  toggleSidebar(): void {
    this.sidebarCollapsed.update((collapsed) => !collapsed);
  }

  toggleAccount(): void {
    this.accountOpen.update((open) => !open);
  }

  /**
   * Arrow keys walk the account menu's items (wrapping), Home/End jump to the ends — the keyboard
   * contract people expect from a dropdown. Tab still leaves the menu normally.
   */
  onAccountKeydown(event: KeyboardEvent): void {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const panel = event.currentTarget as HTMLElement;
    const items = Array.from(panel.querySelectorAll<HTMLElement>('a, button'));
    if (!items.length) return;
    event.preventDefault();
    const current = items.indexOf(document.activeElement as HTMLElement);
    let next = 0;
    if (event.key === 'End') next = items.length - 1;
    else if (event.key === 'ArrowDown') next = current < 0 ? 0 : (current + 1) % items.length;
    else if (event.key === 'ArrowUp') next = current < 0 ? items.length - 1 : (current - 1 + items.length) % items.length;
    items[next].focus();
  }

  /**
   * The skip link's target. Handled here rather than left to the browser: with `<base href="/">` a
   * bare `#main-content` resolves against the base, so on any deep route the native jump would be a
   * full navigation to `/#main-content` instead of a focus move.
   */
  skipToContent(event: Event): void {
    event.preventDefault();
    document.getElementById('main-content')?.focus();
  }

  openPalette(): void {
    this.paletteOpen.set(true);
  }

  /**
   * Ctrl/Cmd-K opens the command palette from anywhere. Bound on the document rather than the shell
   * element so it still fires while focus is inside a routed page.
   */
  @HostListener('document:keydown', ['$event'])
  onKeydown(event: KeyboardEvent): void {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (this.auth.isAuthenticated() && this.hasAppAccess()) this.paletteOpen.set(true);
    }
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    const target = event.target as HTMLElement;
    if (this.accountOpen() && !target?.closest('.account-menu')) this.accountOpen.set(false);
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.accountOpen()) {
      this.accountOpen.set(false);
      this.accountTriggerRef()?.nativeElement.focus();
    }
    this.closeNav(true);
  }

  toggleTheme(): void {
    this.theme.update((current) => {
      if (current === 'light') return 'dark';
      if (current === 'dark') return 'brand';
      return 'light';
    });
  }

  private detectInitialTheme(): 'light' | 'dark' | 'brand' {
    const stored = localStorage.getItem('admin.theme');
    if (stored === 'light' || stored === 'dark' || stored === 'brand') {
      return stored;
    }

    // Guarded: `matchMedia` is absent in a test DOM and in any non-browser render, and a missing
    // OS preference is not a reason for the shell to fail to construct.
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
}
