import { DatePipe } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { UserSession } from '../../core/models/session.models';
import { AuthService } from '../../core/services/auth.service';
import { SessionsService } from '../../core/services/sessions.service';
import { LoadingStateComponent } from '../../shared/loading-state.component';

@Component({
  selector: 'app-sessions',
  imports: [DatePipe, LoadingStateComponent],
  template: `
    <div class="page">
      <header class="page-head">
        <div>
          <p class="eyebrow">Account security</p>
          <h1 class="page-title">Active sessions</h1>
          <p class="subtitle">Review where your account is signed in across applications, and sign out anything you don't recognise.</p>
        </div>
        <button class="btn-secondary" [class.btn-spin]="loading()" type="button" [disabled]="loading()" (click)="load()">{{ loading() ? 'Refreshing…' : 'Refresh' }}</button>
      </header>

      <div aria-live="polite" aria-atomic="true">
        @if (message()) {
          <div class="banner" [class.ok]="messageOk()">
            <span class="grow">{{ message() }}</span>
            <button class="btn-link dismiss" type="button" aria-label="Dismiss message" (click)="message.set('')">✕</button>
          </div>
        }
      </div>

      @if (loading() && !sessions().length) { <app-loading-state mode="list" [count]="3" title="Loading active sessions…" /> }
      @else if (loadFailed() && !sessions().length) {
        <div class="card state" role="alert">
          <strong>Sessions could not be loaded.</strong>
          <span class="muted">Check your connection and try again.</span>
          <button class="btn-secondary" type="button" (click)="load()">Try again</button>
        </div>
      }
      @else if (!sessions().length) {
        <div class="card state"><strong>No active sessions</strong><span class="muted">Your active application sessions will appear here.</span></div>
      }
      @else {
        <ul class="session-list card card-flush" [attr.aria-busy]="loading()" aria-label="Signed-in sessions">
          @for (session of sessions(); track session.id) {
            <li [class.current]="session.isCurrent">
              <div class="app-mark" aria-hidden="true">{{ appDisplayName(session.appKey).slice(0, 2).toUpperCase() }}</div>
              <div class="details">
                <div class="title-row"><h2>{{ appDisplayName(session.appKey) }}</h2>@if (session.isCurrent) { <span class="status ok">This session</span> }</div>
                <strong>{{ session.deviceLabel || 'Unknown device' }}</strong>
                <span>Signed in {{ session.createdAt | date:'medium' }} · Expires {{ session.expiresAt | date:'medium' }}</span>
              </div>
              <button class="btn-secondary btn-sm revoke" [class.btn-spin]="revokingId() === session.id" type="button"
                      [disabled]="revokingId() !== null"
                      [attr.aria-label]="(session.isCurrent ? 'Sign out of ' : 'Revoke ') + appDisplayName(session.appKey) + ' on ' + (session.deviceLabel || 'unknown device')"
                      (click)="revoke(session)">{{ revokingId() === session.id ? 'Removing…' : (session.isCurrent ? 'Sign out' : 'Revoke') }}</button>
            </li>
          }
        </ul>
      }
    </div>
  `,
  styles: [`
    .page { display: grid; gap: var(--space-4); max-width: 860px; }
    .page-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: var(--space-3); }
    .eyebrow { margin: 0 0 var(--space-1); color: var(--brand); font-size: var(--text-xs); font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; }
    .subtitle { margin: var(--space-1) 0 0; max-width: 65ch; }
    .dismiss { color: inherit; padding: 0 var(--space-1); }
    .state { display: grid; justify-items: center; gap: var(--space-2); padding: var(--space-6) var(--space-4); text-align: center; }
    .session-list { list-style: none; margin: 0; padding: 0; }
    .session-list[aria-busy='true'] { opacity: 0.6; transition: opacity var(--transition); }
    .session-list li { display: grid; grid-template-columns: 44px 1fr auto; gap: var(--space-4); align-items: center; padding: var(--space-4); border-bottom: 1px solid var(--border); }
    .session-list li:last-child { border-bottom: 0; }
    .session-list li.current { background: color-mix(in srgb, var(--success-soft) 45%, transparent); }
    .app-mark { width: 44px; height: 44px; display: grid; place-items: center; border: 1px solid var(--brand-border); border-radius: var(--radius-md); background: var(--brand-soft); color: var(--brand); font-weight: 800; }
    .details { display: flex; flex-direction: column; gap: 0.15rem; min-width: 0; }
    .details h2 { margin: 0; font-size: var(--text-md); }
    .details > strong { font-size: var(--text-base); font-weight: 600; }
    .details > span { color: var(--muted); font-size: var(--text-sm); }
    .title-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
    .revoke { color: var(--danger); border-color: var(--danger-border); }
    .revoke:hover:not(:disabled) { background: var(--danger-soft); }
    @media (max-width: 600px) {
      .session-list li { grid-template-columns: 44px 1fr; }
      .session-list .revoke { grid-column: 2; justify-self: start; }
    }
  `],
})
export class SessionsComponent implements OnInit {
  private readonly api = inject(SessionsService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  readonly sessions = signal<UserSession[]>([]);
  readonly loading = signal(true);
  readonly revokingId = signal<string | null>(null);
  readonly message = signal('');
  readonly messageOk = signal(false);
  readonly loadFailed = signal(false);

  /** Known *.keshavsingh.in app keys, shown plainly instead of a raw slug — every session belongs to
   *  one of these, and "which site am I looking at" should never take a second guess. */
  private static readonly APP_NAMES: Record<string, string> = {
    admin: 'Admin',
    hub: 'Keshav Hub',
    blog: 'Blog',
    'content-blog': 'Blog',
    portfolio: 'Portfolio',
    'ghar-ledger': 'Ghar Ledger',
    pratiyogita: 'Pratiyogita',
    studio: 'AnimStudio AI',
    'social-analytics': 'Social Analytics',
    'hindu-panchang': 'Hindu Panchang',
  };

  appDisplayName(appKey: string): string {
    return SessionsComponent.APP_NAMES[appKey.toLowerCase()]
      ?? appKey.replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  }

  ngOnInit() { this.load(); }

  load() {
    this.loading.set(true);
    this.loadFailed.set(false);
    this.api.list().subscribe({
      next: (sessions) => { this.sessions.set(sessions); this.loading.set(false); },
      error: () => {
        this.loading.set(false);
        this.loadFailed.set(true);
        // With rows already on screen a failed refresh is a message, not an empty page.
        if (this.sessions().length) { this.messageOk.set(false); this.message.set('Sessions could not be refreshed.'); }
      },
    });
  }

  revoke(session: UserSession) {
    const app = this.appDisplayName(session.appKey);
    if (!confirm(session.isCurrent ? `Sign out of ${app} on this device?` : `Revoke the ${app} session on ${session.deviceLabel || 'an unknown device'}?`)) return;
    this.message.set('');
    this.revokingId.set(session.id);
    this.api.revoke(session.id).subscribe({ next: () => {
      this.revokingId.set(null);
      if (session.isCurrent) { this.auth.forceClear(); void this.router.navigate(['/login']); return; }
      this.sessions.update((items) => items.filter((item) => item.id !== session.id));
      this.messageOk.set(true);
      this.message.set(`${app} session revoked.`);
    }, error: () => { this.revokingId.set(null); this.messageOk.set(false); this.message.set('The session could not be revoked.'); } });
  }
}