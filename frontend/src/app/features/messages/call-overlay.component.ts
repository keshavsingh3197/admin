import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { SrcObjectDirective } from '../../core/directives/src-object.directive';
import { CallService, formatDuration } from '../../core/services/call.service';
import { ChatService } from '../../core/services/chat.service';
import { DirectoryUser } from '../../core/models/chat.models';
import { PeerView } from '../../core/models/call.models';
import { I18nService } from '../../core/services/i18n.service';
import { LocaleFormat } from '../inbox/locale-format';

/**
 * The call card: ring / answer, the roster (who's on, who's still ringing), video tiles for everyone,
 * add-someone-by-search, and the controls that matter when something is wrong — volume, output device,
 * microphone, and a per-person "sending / receiving" readout so one-way audio is visible, not guesswork.
 *
 * Mounted by the app shell (not the Messages page) so a call rings and can be run from anywhere in
 * admin. Audio playback itself lives in CallService; this is only UI.
 */
@Component({
  selector: 'app-call-overlay',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, SrcObjectDirective],
  template: `
    @if (call.busy()) {
      <div class="call-card" [class.wide]="showVideo()" role="dialog" aria-labelledby="call-name" aria-describedby="call-status">
        <div class="who">
          <span class="avatar" aria-hidden="true">{{ initials() }}</span>
          <span class="meta">
            <strong class="name" id="call-name">{{ call.title() || t('admin.moderation.call') }}</strong>
            <span class="status" id="call-status">{{ status() }}</span>
            <!-- The visible status ticks every second while connected; announce only phase changes. -->
            <span class="sr-only" aria-live="polite">{{ announcement() }}</span>
          </span>
          @if (call.onCall()) {
            <button class="cbtn icon" type="button" (click)="rosterOpen.set(!rosterOpen())"
                    [attr.aria-expanded]="rosterOpen()" [attr.aria-label]="t('admin.call.rosterAria', { count: fmt.number(call.joinedCount()) })"
                    [title]="t('admin.call.rosterTitle', { count: fmt.number(call.joinedCount()) })">👥 {{ fmt.number(call.joinedCount()) }}</button>
          }
        </div>

        @if (rosterOpen() && call.onCall()) {
          <ul class="roster">
            @for (p of call.roster(); track p.userId) {
              <li>
                <span class="dot" [class.on]="p.state === 'joined'" [class.ring]="p.state === 'invited'" aria-hidden="true"></span>
                {{ p.displayName }}
                @if (p.isOwner) { <em class="tag">{{ t('admin.call.host') }}</em> }
                <span class="pstate">{{ participantState(p.state) }}</span>
              </li>
            }
          </ul>
          <div class="add">
            <input class="search" type="search" [placeholder]="t('admin.call.addSomeone')" [(ngModel)]="query"
                   (focus)="loadDirectory()" (ngModelChange)="query = $event" [attr.aria-label]="t('admin.call.searchPeople')" />
            @if (matches().length) {
              <ul class="results">
                @for (u of matches(); track u.id) {
                  <li><button type="button" (click)="add(u)">
                    <span class="dot" [class.on]="u.presence === 'online'" aria-hidden="true"></span>{{ u.displayName }}
                    <span class="sr-only">— {{ t('admin.call.addToCall') }}</span></button></li>
                }
              </ul>
            }
          </div>
        }

        @if (showVideo()) {
          <div class="tiles" [class.gallery]="call.layout() === 'gallery'"
               [style.--cols]="gridColumns()">
            @for (peer of call.peers(); track peer.userId) {
              <div class="tile">
                @if (peer.video && peer.videoLive) {
                  <video [appSrcObject]="peer.video" autoplay playsinline muted></video>
                } @else {
                  <div class="camoff"><span class="avatar big" aria-hidden="true">{{ nameInitials(peer.displayName) }}</span>
                    <small>{{ t(peer.connected ? 'admin.call.cameraOff' : 'admin.call.connecting') }}</small></div>
                }
                <span class="label">{{ peer.displayName }}
                  @if (peer.stats && !peer.stats.receiving) { <em class="warn" [title]="t('admin.call.noAudioArriving')">⚠</em> }
                  @if (peer.stats?.transport === 'relayed') { <em [title]="t('admin.call.relayed')">🛰️</em> }
                </span>
              </div>
            }
            <div class="tile local">
              @if (call.localPreview() && call.cameraOn()) {
                <video [appSrcObject]="call.localPreview()" autoplay playsinline muted></video>
              } @else {
                <div class="camoff"><small>{{ t('admin.call.yourCameraOff') }}</small></div>
              }
              <span class="label">{{ t('admin.common.you') }}</span>
            </div>
          </div>
        }

        @if (call.onCall()) {
          <!-- Level meters make the usual culprits obvious: no mic bar = we're sending silence, no
               "them" bar = nothing is arriving, bar but no sound = wrong output device. -->
          <div class="meters">
            <span class="meter" [title]="t('admin.call.micLevel')"><span aria-hidden="true">🎙️</span>
              <i class="bar" role="meter" [attr.aria-label]="t('admin.call.micLevel')" aria-valuemin="0" aria-valuemax="100" [attr.aria-valuenow]="micPercent()"><b [style.width.%]="micPercent()"></b></i>
            </span>
            <span class="meter" [title]="t('admin.call.loudestIncoming')"><span aria-hidden="true">🔊</span>
              <i class="bar" role="meter" [attr.aria-label]="t('admin.call.incomingLevel')" aria-valuemin="0" aria-valuemax="100" [attr.aria-valuenow]="loudestPeerPercent()"><b [style.width.%]="loudestPeerPercent()"></b></i>
            </span>
            @if (silentPeers().length) {
              <span class="flags"><span class="bad" [title]="silentPeers().join(', ')">
                {{ t('admin.call.noAudioFrom', { count: fmt.number(silentPeers().length) }) }}</span></span>
            }
          </div>

          @if (call.needsSoundUnlock()) {
            <button class="unlock" type="button" (click)="call.unlockSound()">🔈 {{ t('admin.call.enableSound') }}</button>
          }

          <div class="vol">
            <button class="cbtn icon" type="button" (click)="call.volumeDown()" [attr.aria-label]="t('admin.call.volumeDown')">−</button>
            <input class="slider" type="range" min="0" max="100" step="5" [value]="volumePercent()"
                   (input)="onVolume($event)" [attr.aria-label]="t('admin.call.volume')" />
            <button class="cbtn icon" type="button" (click)="call.volumeUp()" [attr.aria-label]="t('admin.call.volumeUp')">+</button>
            <span class="vol-val">{{ fmt.percent(volumePercent() / 100) }}</span>
          </div>

          @if (call.canSelectSpeaker() || call.microphones().length > 1 || call.cameras().length > 1) {
            <div class="devices">
              @if (call.cameras().length > 1) {
                <label><span aria-hidden="true">📷</span><span class="sr-only">{{ t('admin.call.camera') }}</span>
                  <select [value]="call.cameraId()" (change)="onCamera($event)">
                    <option value="">{{ t('admin.call.defaultCamera') }}</option>
                    @for (d of call.cameras(); track d.deviceId) {
                      <option [value]="d.deviceId">{{ d.label || t('admin.call.camera') }}</option>
                    }
                  </select>
                </label>
              }
              @if (call.canSelectSpeaker()) {
                <label><span aria-hidden="true">🔊</span><span class="sr-only">{{ t('admin.call.audioOutput') }}</span>
                  <select [value]="call.speakerId()" (change)="onSpeaker($event)">
                    <option value="">{{ t('admin.call.defaultOutput') }}</option>
                    @for (d of call.speakers(); track d.deviceId) {
                      <option [value]="d.deviceId">{{ d.label || t('admin.call.outputDevice') }}</option>
                    }
                  </select>
                </label>
              }
              @if (call.microphones().length > 1) {
                <label><span aria-hidden="true">🎙️</span><span class="sr-only">{{ t('admin.call.microphone') }}</span>
                  <select [value]="call.micId()" (change)="onMic($event)">
                    <option value="">{{ t('admin.call.defaultMicrophone') }}</option>
                    @for (d of call.microphones(); track d.deviceId) {
                      <option [value]="d.deviceId">{{ d.label || t('admin.call.microphone') }}</option>
                    }
                  </select>
                </label>
              }
            </div>
          }
        }

        <div class="actions">
          @switch (call.phase()) {
            @case ('incoming') {
              <button class="cbtn accept" type="button" (click)="call.accept()" [title]="t('admin.call.answer')">
                {{ call.isVideo() ? '📹' : '📞' }} {{ t('admin.call.answer') }}</button>
              <button class="cbtn end" type="button" (click)="call.decline()" [title]="t('admin.call.decline')">{{ t('admin.call.decline') }}</button>
            }
            @case ('ended') {
              <button class="cbtn plain" type="button" (click)="call.dismiss()">{{ t('admin.call.dismiss') }}</button>
            }
            @default {
              @if (call.onCall()) {
                <button class="cbtn plain" type="button" [class.on]="call.muted()" (click)="call.toggleMute()"
                        [attr.aria-pressed]="call.muted()" [attr.aria-label]="t('admin.call.muteMic')"
                        [title]="t(call.muted() ? 'admin.call.unmute' : 'admin.call.mute')">{{ call.muted() ? '🔇' : '🎙️' }}</button>
                <button class="cbtn plain" type="button" [class.on]="call.cameraOn()" (click)="call.toggleCamera()"
                        [attr.aria-pressed]="call.cameraOn()" [attr.aria-label]="t('admin.call.camera')"
                        [title]="t(call.cameraOn() ? 'admin.call.cameraTurnOff' : 'admin.call.cameraTurnOn')">📹</button>
                @if (call.cameraOn() && call.cameras().length > 1) {
                  <button class="cbtn plain" type="button" (click)="call.flipCamera()"
                          [title]="t('admin.call.switchCamera')" [attr.aria-label]="t('admin.call.switchCamera')">🔄</button>
                }
                @if (showVideo()) {
                  <button class="cbtn plain" type="button" (click)="call.toggleLayout()"
                          [attr.aria-label]="t(call.layout() === 'pip' ? 'admin.call.switchGallery' : 'admin.call.switchSpotlight')"
                          [title]="t(call.layout() === 'pip' ? 'admin.call.galleryView' : 'admin.call.spotlightView')">
                    {{ call.layout() === 'pip' ? '▦' : '◲' }}</button>
                }
              }
              <button class="cbtn end" type="button" (click)="call.hangUp()" [title]="t('admin.call.leaveTitle')">✕ {{ t('admin.call.leave') }}</button>
            }
          }
        </div>
      </div>
    }
  `,
  styles: [`
    .call-card {
      position: fixed; right: 1rem; bottom: 1rem; z-index: 60; width: min(340px, calc(100vw - 2rem));
      display: flex; flex-direction: column; gap: .7rem; padding: .9rem 1rem;
      background: var(--surface); color: var(--text); border: 1px solid var(--border);
      border-radius: var(--radius-lg); box-shadow: var(--shadow-lg);
      max-height: calc(100vh - 2rem); overflow: auto;
    }
    .call-card.wide { width: min(680px, calc(100vw - 2rem)); }
    .who { display: flex; align-items: center; gap: .7rem; min-width: 0; }
    .avatar {
      width: 40px; height: 40px; flex: none; border-radius: 50%; display: grid; place-items: center;
      background: var(--brand); color: var(--brand-text); font-weight: 600; font-size: .9rem;
    }
    .avatar.big { width: 52px; height: 52px; font-size: 1rem; }
    .meta { display: flex; flex-direction: column; min-width: 0; flex: 1; }
    .name { font-size: .95rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .status { color: var(--muted); font-size: .8rem; }

    .roster { list-style: none; margin: 0; padding: .4rem .5rem; display: flex; flex-direction: column; gap: .25rem;
              background: var(--bg); border: 1px solid var(--border); border-radius: 8px; font-size: .82rem; }
    .roster li { display: flex; align-items: center; gap: .4rem; }
    .roster .pstate { margin-left: auto; color: var(--muted); font-size: .74rem; }
    .tag { font-size: .68rem; background: var(--surface); border: 1px solid var(--border);
           border-radius: 99px; padding: 0 .35rem; font-style: normal; color: var(--muted); }
    .dot { width: 8px; height: 8px; border-radius: 50%; flex: none; background: var(--faint); }
    .dot.on { background: var(--success); } .dot.ring { background: var(--warning); }

    .add { position: relative; }
    .search { width: 100%; box-sizing: border-box; padding: .35rem .5rem; font-size: .82rem;
              background: var(--bg); color: var(--text); border: 1px solid var(--border); border-radius: 8px; }
    .results { list-style: none; margin: .25rem 0 0; padding: 0; max-height: 140px; overflow: auto;
               border: 1px solid var(--border); border-radius: 8px; background: var(--surface); }
    .results button { display: flex; align-items: center; gap: .4rem; width: 100%; text-align: left;
                      background: none; border: none; border-bottom: 1px solid var(--border);
                      padding: .35rem .5rem; font-size: .82rem; color: var(--text); cursor: pointer; }
    .results button:hover { background: var(--bg); }

    .tiles { display: grid; gap: .4rem; grid-template-columns: repeat(var(--cols, 1), 1fr); position: relative; }
    .tile { position: relative; background: #0b1020; border-radius: 10px; overflow: hidden; aspect-ratio: 4 / 3; }
    .tile video { width: 100%; height: 100%; object-fit: cover; display: block; }
    .tile.local video { transform: scaleX(-1); } /* mirror our own preview, like every other call app */
    .tile .label { position: absolute; left: .35rem; bottom: .3rem; font-size: .7rem; color: #e7ecf5;
                   background: color-mix(in srgb, #0b1020 65%, transparent); border-radius: 6px; padding: 0 .35rem;
                   max-width: calc(100% - .7rem); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .tile .warn { color: #ffb4a9; font-style: normal; }
    /* Spotlight: first remote tile fills the row, ours floats in the corner. */
    .tiles:not(.gallery) { grid-template-columns: 1fr; }
    .tiles:not(.gallery) .tile.local {
      position: absolute; right: .5rem; bottom: .5rem; width: 28%; aspect-ratio: 4 / 3;
      border: 1px solid color-mix(in srgb, var(--surface) 25%, transparent); border-radius: 8px;
    }
    .camoff { position: absolute; inset: 0; display: grid; place-items: center; gap: .3rem; color: var(--border-strong); }
    .camoff small { font-size: .72rem; }

    .meters { display: flex; align-items: center; gap: .6rem; font-size: .78rem; color: var(--muted); }
    .meter { display: inline-flex; align-items: center; gap: .3rem; }
    .bar { display: inline-block; width: 54px; height: 6px; border-radius: 99px; background: var(--border); overflow: hidden; }
    .bar b { display: block; height: 100%; background: var(--success); transition: width .2s linear; }
    .flags { margin-left: auto; }
    .flags .bad { color: var(--danger); font-weight: 600; }

    .unlock { background: var(--warning-soft); color: var(--warning); border: 1px solid var(--warning-border); border-radius: 8px;
              padding: .35rem .6rem; font-size: .8rem; cursor: pointer; }

    .vol { display: flex; align-items: center; gap: .4rem; }
    .slider { flex: 1; accent-color: var(--brand); }
    .vol-val { font-size: .74rem; color: var(--muted); width: 2.6rem; text-align: right; }

    .devices { display: flex; flex-direction: column; gap: .3rem; }
    .devices label { display: flex; align-items: center; gap: .35rem; font-size: .78rem; color: var(--muted); }
    .devices select { flex: 1; min-width: 0; background: var(--bg); color: var(--text);
                      border: 1px solid var(--border); border-radius: 6px; padding: .2rem .3rem; font-size: .78rem; }

    .actions { display: flex; gap: .4rem; flex-wrap: wrap; }
    .cbtn { border: 1px solid var(--border); background: var(--bg); color: var(--text);
            border-radius: 8px; padding: .4rem .7rem; font-size: .82rem; cursor: pointer; }
    .cbtn.icon { padding: .2rem .5rem; }
    .cbtn.accept { background: var(--success); border-color: transparent; color: var(--on-accent); }
    .cbtn.end { background: transparent; color: var(--danger); border-color: color-mix(in srgb, var(--danger-border) 40%, transparent); }
    .cbtn.plain.on { background: var(--brand); color: var(--brand-text); border-color: transparent; }
    .cbtn:hover { border-color: var(--border-strong); }
    .cbtn.end:hover { background: var(--danger-soft); }
    .cbtn:focus-visible, .results button:focus-visible, .unlock:focus-visible { outline: none; box-shadow: var(--focus-ring); }
    @media (prefers-reduced-motion: no-preference) {
      .call-card { animation: rise .18s ease-out; }
      @keyframes rise { from { transform: translateY(8px); opacity: 0; } to { transform: none; opacity: 1; } }
    }
  `],
})
export class CallOverlayComponent {
  readonly call = inject(CallService);
  private chat = inject(ChatService);
  private readonly i18n = inject(I18nService);
  /** Template shorthand; a method call (not a pure pipe) so a language switch re-renders in place. */
  protected readonly t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected readonly fmt = new LocaleFormat(this.i18n);

  readonly rosterOpen = signal(false);
  readonly directory = signal<DirectoryUser[]>([]);
  query = '';

  readonly showVideo = computed(() =>
    this.call.isVideo() && this.call.phase() !== 'incoming' && this.call.phase() !== 'ended');

  /** One column for a spotlight, otherwise a square-ish grid that fits everyone including us. */
  readonly gridColumns = computed(() => {
    if (this.call.layout() === 'pip') return 1;
    const tiles = this.call.peers().length + 1;
    return tiles <= 1 ? 1 : tiles <= 4 ? 2 : 3;
  });

  readonly initials = computed(() => this.nameInitials(this.call.title()));

  readonly status = computed(() => {
    const video = this.call.isVideo();
    const ringing = this.call.ringingCount();
    switch (this.call.phase()) {
      case 'incoming': return this.t(video ? 'admin.call.incomingVideo' : 'admin.call.incomingAudio');
      case 'outgoing': return ringing > 1 ? this.t('admin.call.ringingPeople', { count: this.fmt.number(ringing) }) : this.t('admin.call.calling');
      case 'connecting': return this.t('admin.call.connecting');
      case 'active': {
        const people = this.call.joinedCount();
        const extra = ringing ? ` · ${this.t('admin.call.ringingCount', { count: this.fmt.number(ringing) })}` : '';
        return `${formatDuration(this.call.elapsed())} · ${this.t('admin.call.onCall', { count: this.fmt.number(people) })}${extra}`;
      }
      case 'ended': return this.call.message() ?? this.t('admin.call.ended');
      default: return '';
    }
  });

  /** What a screen reader hears: the phase, not the running clock. */
  readonly announcement = computed(() =>
    this.call.phase() === 'active'
      ? this.t('admin.call.connectedOnCall', { count: this.fmt.number(this.call.joinedCount()) })
      : this.status());

  readonly volumePercent = computed(() => Math.round(this.call.volume() * 100));
  readonly micPercent = computed(() => levelToPercent(this.call.micLevel()));
  readonly loudestPeerPercent = computed(() =>
    levelToPercent(Math.max(0, ...this.call.peers().map(p => p.stats?.level ?? 0))));

  /** Connected peers whose audio isn't arriving — the thing to name when someone says "I can't hear". */
  readonly silentPeers = computed(() =>
    this.call.peers().filter(p => p.connected && p.stats && !p.stats.receiving).map(p => p.displayName));

  readonly matches = computed(() => {
    const q = this.query.trim().toLowerCase();
    if (q.length < 1) return [];
    const inCall = new Set(this.call.roster().map(p => p.userId));
    return this.directory()
      .filter(u => !inCall.has(u.id) && u.displayName.toLowerCase().includes(q))
      .slice(0, 6);
  });

  participantState(state: string): string {
    return ['invited', 'joined', 'left', 'declined'].includes(state) ? this.t('admin.call.pstate.' + state) : state;
  }

  loadDirectory(): void {
    if (this.directory().length) return;
    this.chat.directory().subscribe({ next: d => this.directory.set(d), error: () => {} });
  }

  add(user: DirectoryUser): void {
    this.query = '';
    this.call.addParticipant(user.id);
  }

  nameInitials(name: string): string {
    const trimmed = (name ?? '').trim();
    if (!trimmed) return '?';
    return trimmed.split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase() ?? '').join('') || '?';
  }

  onVolume(event: Event): void {
    this.call.setVolume(Number((event.target as HTMLInputElement).value) / 100);
  }

  onSpeaker(event: Event): void {
    void this.call.selectSpeaker((event.target as HTMLSelectElement).value);
  }

  onMic(event: Event): void {
    void this.call.selectMic((event.target as HTMLSelectElement).value);
  }

  onCamera(event: Event): void {
    void this.call.selectCamera((event.target as HTMLSelectElement).value);
  }
}

/** Audio levels are 0..1 but conversational speech sits low — scale so the bar is actually readable. */
function levelToPercent(level: number | undefined): number {
  if (!level || level <= 0) return 0;
  return Math.min(100, Math.round(Math.sqrt(level) * 140));
}

/** Re-exported so templates can type the tile list. */
export type { PeerView };
