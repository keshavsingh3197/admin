import {
  ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, effect, inject, signal, viewChild,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { CallService } from '../../core/services/call.service';
import { ChatService } from '../../core/services/chat.service';
import { MeetingsService } from '../../core/services/meetings.service';
import { Meeting, SaveMeeting } from '../../core/models/meeting.models';
import { CallMedia } from '../../core/models/call.models';
import { Conversation, DirectoryUser } from '../../core/models/chat.models';
import { I18nService } from '../../core/services/i18n.service';
import { LocaleFormat } from '../inbox/locale-format';

type MeetingsView = 'agenda' | 'calendar';

interface MonthCell {
  /** Local yyyy-mm-dd. */
  key: string;
  date: number;
  inMonth: boolean;
  isToday: boolean;
  items: Meeting[];
}

const VIEW_KEY = 'admin.meetings.view';
/** How long a transient error banner stays up before clearing itself, in milliseconds. */
const ERROR_TOAST_MS = 6_000;

/**
 * The meeting calendar: an agenda of what's coming up or a month grid, a form to schedule one, and a
 * Join button that opens the meeting's call room once the window is open. Reminders arrive over the
 * chat hub (the shell shows them), so this page doesn't poll.
 */
@Component({
  selector: 'app-meetings',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="page">
      <header class="head">
        <div>
          <h1 class="page-title">{{ t('admin.nav.meetings') }}</h1>
          <p class="subtitle">{{ t('admin.meetings.subtitle') }}</p>
        </div>
        <div class="head-tools">
          <div class="seg" role="group" [attr.aria-label]="t('admin.meetings.view')">
            <button type="button" class="seg-btn" [class.on]="view() === 'agenda'" (click)="setView('agenda')"
                    [attr.aria-pressed]="view() === 'agenda'"><span aria-hidden="true">☰</span> {{ t('admin.meetings.agenda') }}</button>
            <button type="button" class="seg-btn" [class.on]="view() === 'calendar'" (click)="setView('calendar')"
                    [attr.aria-pressed]="view() === 'calendar'"><span aria-hidden="true">▦</span> {{ t('admin.meetings.calendar') }}</button>
          </div>
          @if (view() === 'agenda') {
            <label class="chk"><input type="checkbox" [(ngModel)]="includePast" (ngModelChange)="load()" /> {{ t('admin.meetings.showPast') }}</label>
          }
          @if (canAskForAlerts()) {
            <button type="button" class="btn secondary sm" (click)="enableAlerts()" [title]="t('admin.meetings.alertsHint')">
              <span aria-hidden="true">🔔</span> {{ t('admin.meetings.alerts') }}</button>
          }
          <button type="button" class="btn primary sm" (click)="openForm(undefined, $event)">＋ {{ t('admin.meetings.schedule') }}</button>
        </div>
      </header>

      @if (error(); as msg) {
        <div class="banner" role="alert">
          <span class="grow">⚠️ {{ msg }}</span>
          @if (loadFailed()) { <button type="button" class="btn-sm btn-secondary" (click)="load()">{{ t('common.actions.retry') }}</button> }
          <button type="button" class="icon-btn" [attr.aria-label]="t('admin.common.dismissMessage')" (click)="error.set(null)">✕</button>
        </div>
      }
      <p class="sr-only" aria-live="polite">{{ liveStatus() }}</p>

      @if (view() === 'calendar') {
        <section class="cal" aria-labelledby="cal-month">
          <header class="cal-head">
            <button type="button" class="btn secondary xs" (click)="shiftMonth(-1)" [attr.aria-label]="t('admin.common.previousMonth')">‹</button>
            <h2 id="cal-month" aria-live="polite">{{ monthLabel() }}</h2>
            <button type="button" class="btn secondary xs" (click)="shiftMonth(1)" [attr.aria-label]="t('admin.common.nextMonth')">›</button>
            <button type="button" class="btn secondary xs today" (click)="goToday()">{{ t('admin.common.today') }}</button>
          </header>
          <div class="cal-grid">
            @for (d of weekdayNames(); track d) { <span class="cal-dow" aria-hidden="true">{{ d }}</span> }
            @for (cell of monthCells(); track cell.key) {
              <div class="cal-cell"
                   [class.other]="!cell.inMonth" [class.today]="cell.isToday"
                   [class.sel]="cell.key === selectedDay()">
                <button class="cal-date-btn" type="button" (click)="selectDay(cell.key)"
                        [attr.aria-pressed]="cell.key === selectedDay()"
                        [attr.aria-label]="dayLabel(cell)">
                  <span class="cal-date">{{ cell.date }}</span>
                  @if (cell.items.length) { <span class="cal-count" aria-hidden="true">{{ cell.items.length }}</span> }
                </button>
                @for (m of cell.items.slice(0, 3); track m.id) {
                  <button class="chip" type="button" [class.cancelled]="m.status === 'cancelled'"
                          [title]="m.title" (click)="open(m, $event)">{{ fmt.date(m.startsAt, 'time') }} {{ m.title }}</button>
                }
                @if (cell.items.length > 3) {
                  <button class="more" type="button" (click)="selectDay(cell.key)">{{ t('admin.meetings.more', { count: cell.items.length - 3 }) }}</button>
                }
              </div>
            }
          </div>
        </section>
        @if (selectedDay()) {
          <div class="day-filter">
            <span>{{ t('admin.meetings.showingDay', { day: selectedDayLabel() }) }}</span>
            <button type="button" class="btn-link" (click)="selectedDay.set(null)">{{ t('admin.meetings.showAll') }}</button>
          </div>
        }
      }

      @if (loading() && !meetings().length) {
        <div class="loading-list" role="status" aria-live="polite">
          <span class="sr-only">{{ t('admin.meetings.loading') }}</span>
          @for (i of [1, 2, 3]; track i) { <div class="skeleton sk-row"></div> }
        </div>
      }

      @for (group of grouped(); track group.day) {
        <section class="day" [attr.aria-label]="group.day">
          <h2>{{ group.day }}</h2>
          @for (m of group.items; track m.id) {
            <article class="card" [class.cancelled]="m.status === 'cancelled'"
                     [class.sel]="m.id === selected()?.id" (click)="open(m, $event)">
              <div class="when">
                <strong>{{ fmt.date(m.startsAt, 'time') }}</strong>
                <small>{{ t('admin.meetings.minutes', { count: fmt.number(m.durationMinutes) }) }}</small>
              </div>
              <div class="what">
                <h3 class="title"><span aria-hidden="true">{{ m.media === 'video' ? '📹' : '📞' }}</span> {{ m.title }}
                  @if (m.status === 'cancelled') { <span class="badge neutral">{{ t('admin.meetings.status.cancelled') }}</span> }
                  @else if (m.status === 'started') { <span class="badge ok">{{ t('admin.meetings.inProgress') }}</span> }
                </h3>
                @if (m.description) { <span class="desc">{{ m.description }}</span> }
                <span class="people">
                  {{ m.isOwner ? t('admin.common.you') : m.ownerName }} ·
                  {{ t('admin.meetings.invitedCount', { count: fmt.number(m.invitees.length) }) }}@if (m.invitees.length) { : {{ inviteeNames(m) }} }
                </span>
              </div>
              <div class="ops">
                @if (m.canJoin && m.status !== 'cancelled') {
                  <button type="button" class="btn primary xs" [disabled]="calls.busy()"
                          [attr.aria-label]="t('admin.meetings.joinNamed', { title: m.title })"
                          (click)="join(m); $event.stopPropagation()">{{ t('admin.meetings.join') }}</button>
                }
                <button type="button" class="btn secondary xs" [attr.aria-label]="t('admin.meetings.detailsFor', { title: m.title })"
                        (click)="open(m, $event); $event.stopPropagation()">{{ t('admin.meetings.details') }}</button>
              </div>
            </article>
          }
        </section>
      }
      @if (!loading() && !loadFailed() && !grouped().length) {
        <div class="empty card-empty">
          <span class="empty-icon" aria-hidden="true">📅</span>
          @if (selectedDay()) {
            <strong>{{ t('admin.meetings.nothingOn', { day: selectedDayLabel() }) }}</strong>
            <button type="button" class="btn secondary sm" (click)="selectedDay.set(null)">{{ t('admin.meetings.showAllMeetings') }}</button>
          } @else {
            <strong>{{ t('admin.meetings.nothingScheduled') }}</strong>
            <span>{{ t(includePast ? 'admin.meetings.noneYet' : 'admin.meetings.noneUpcoming') }} {{ t('admin.meetings.scheduleHint') }}</span>
            <button type="button" class="btn primary sm" (click)="openForm(undefined, $event)">＋ {{ t('admin.meetings.scheduleTitle') }}</button>
          }
        </div>
      }

      <!-- Details panel: everything about one meeting, plus the things you do to it. -->
      @if (selected(); as m) {
        <div class="overlay" (click)="closeDetails()">
          <div class="panel wide" role="dialog" aria-modal="true" aria-labelledby="mt-detail-title" (click)="$event.stopPropagation()">
            <header class="p-head">
              <h2 class="p-title" id="mt-detail-title"><span aria-hidden="true">{{ m.media === 'video' ? '📹' : '📞' }}</span> {{ m.title }}</h2>
              <button #dialogClose type="button" class="icon-btn" (click)="closeDetails()" [attr.aria-label]="t('admin.meetings.closeDetails')">✕</button>
            </header>

            <div class="p-body pad">
              <dl class="facts">
                <dt>{{ t('admin.meetings.when') }}</dt>
                <dd>{{ fmt.date(m.startsAt, 'fullDate') }}, {{ fmt.date(m.startsAt, 'time') }} – {{ fmt.date(endOf(m), 'time') }}
                  <span class="muted">({{ t('admin.meetings.minutes', { count: fmt.number(m.durationMinutes) }) }})</span></dd>

                <dt>{{ t('admin.common.status') }}</dt>
                <dd>
                  <span class="badge" [ngClass]="statusTone(m.status)">{{ statusLabel(m.status) }}</span>
                  @if (m.canJoin && m.status !== 'cancelled') { <span class="badge ok">{{ t('admin.meetings.joinableNow') }}</span> }
                </dd>

                <dt>{{ t('admin.meetings.organiser') }}</dt>
                <dd>{{ m.isOwner ? t('admin.common.you') : m.ownerName }}</dd>

                <dt>{{ t('admin.meetings.participants') }}</dt>
                <dd class="people-list">
                  @for (i of m.invitees; track i.id) { <span class="member">{{ i.displayName }}</span> }
                  @if (!m.invitees.length) { <span class="muted">{{ t('admin.meetings.nobodyInvited') }}</span> }
                </dd>

                @if (m.description) {
                  <dt>{{ t('admin.nav.notes') }}</dt>
                  <dd class="notes">{{ m.description }}</dd>
                }

                <dt><label for="mt-link">{{ t('admin.meetings.link') }}</label></dt>
                <dd class="link-row">
                  <input id="mt-link" class="input" readonly [value]="api.linkFor(m.id)" (click)="selectAll($event)" />
                  <button type="button" class="btn secondary xs" (click)="copyLink(m)">{{ copied() ? '✓ ' + t('admin.common.copiedCap') : t('admin.common.copy') }}</button>
                </dd>
              </dl>

              @if (m.isOwner && addingPeople()) {
                <div class="add-people" role="group" aria-labelledby="mt-add-lbl">
                  <span class="lbl" id="mt-add-lbl">{{ t('admin.meetings.addParticipants') }}</span>
                  @for (u of addableFor(m); track u.id) {
                    <button class="dir-row" type="button" (click)="togglePick(u)" [attr.aria-pressed]="picked().includes(u.id)">
                      <span class="pick" aria-hidden="true">{{ picked().includes(u.id) ? '☑' : '☐' }}</span>
                      <span class="dot" [class]="u.presence" aria-hidden="true"></span>{{ u.displayName }}
                    </button>
                  }
                  @if (!addableFor(m).length) { <p class="muted pad">{{ t('admin.meetings.allInvited') }}</p> }
                  <div class="add-ops">
                    <button type="button" class="btn primary xs" [class.btn-spin]="detailBusy()" [disabled]="!picked().length || detailBusy()" (click)="addPeople(m)">
                      {{ t('common.actions.add') }}{{ picked().length ? ' ' + fmt.number(picked().length) : '' }}</button>
                    <button type="button" class="btn secondary xs" (click)="addingPeople.set(false)">{{ t('admin.common.done') }}</button>
                  </div>
                </div>
              }

              @if (detailError()) { <p class="banner" role="alert">{{ detailError() }}</p> }
            </div>

            <footer class="p-foot wrap">
              @if (m.canJoin && m.status !== 'cancelled') {
                <button type="button" class="btn primary sm" [disabled]="calls.busy()" (click)="join(m)">{{ t('admin.meetings.joinCall') }}</button>
              }
              @if (m.isOwner && m.status !== 'cancelled') {
                <button type="button" class="btn secondary sm" (click)="openForm(m)">{{ t('common.actions.edit') }}</button>
                <button type="button" class="btn secondary sm" (click)="addingPeople.set(!addingPeople())"
                        [attr.aria-expanded]="addingPeople()">＋ {{ t('admin.meetings.participants') }}</button>
                <button type="button" class="btn secondary sm" [disabled]="detailBusy()" (click)="cancel(m)">{{ t('admin.meetings.cancelMeeting') }}</button>
              }
              @if (m.isOwner) {
                <button type="button" class="btn danger sm push" [disabled]="detailBusy()" (click)="remove(m)">{{ t('common.actions.delete') }}</button>
              }
            </footer>
          </div>
        </div>
      }

      @if (formOpen()) {
        <div class="overlay" (click)="closeForm()">
          <form class="panel" role="dialog" aria-modal="true" aria-labelledby="mt-form-title" novalidate
                (click)="$event.stopPropagation()" (ngSubmit)="save()">
            <header class="p-head">
              <h2 class="p-title" id="mt-form-title">{{ t(editing() ? 'admin.meetings.editTitle' : 'admin.meetings.scheduleTitle') }}</h2>
              <button type="button" class="icon-btn" (click)="closeForm()" [attr.aria-label]="t('admin.common.closeForm')">✕</button>
            </header>
            <div class="p-body pad">
              <label class="f">{{ t('admin.common.title') }} <span class="req" aria-hidden="true">*</span>
                <input #formFirst class="input" [(ngModel)]="form.title" name="title" [placeholder]="t('admin.meetings.titlePlaceholder')" required maxlength="200" />
              </label>
              <label class="f">{{ t('admin.nav.notes') }}
                <textarea class="input" rows="2" [(ngModel)]="form.description" name="description"
                          [placeholder]="t('admin.meetings.notesPlaceholder')"></textarea>
              </label>
              <div class="row">
                <label class="f">{{ t('admin.meetings.starts') }} <span class="req" aria-hidden="true">*</span>
                  <input class="input" type="datetime-local" [(ngModel)]="form.localStart" name="startsAt" required />
                </label>
                <label class="f narrow">{{ t('admin.meetings.minutesLabel') }}
                  <input class="input" type="number" min="5" max="480" step="5"
                         [(ngModel)]="form.durationMinutes" name="duration" />
                </label>
              </div>
              <div class="row">
                <label class="f">{{ t('admin.meetings.kind') }}
                  <select class="input" [(ngModel)]="form.media" name="media">
                    <option value="video">📹 {{ t('admin.meetings.video') }}</option>
                    <option value="audio">📞 {{ t('admin.meetings.audio') }}</option>
                  </select>
                </label>
                <label class="f">{{ t('admin.meetings.postSummaryTo') }}
                  <select class="input" [(ngModel)]="form.conversationId" name="conversationId">
                    <option value="">{{ t('admin.meetings.noThread') }}</option>
                    @for (c of threads(); track c.id) {
                      <option [value]="c.id">{{ c.isGroup ? '👪 ' : '' }}{{ c.partnerName }}</option>
                    }
                  </select>
                </label>
              </div>
              <label class="chk"><input type="checkbox" [(ngModel)]="form.postSummary" name="postSummary" />
                {{ t('admin.meetings.postSummaryHint') }}</label>

              <div class="invitees" role="group" aria-labelledby="mt-inv-lbl">
                <span class="lbl" id="mt-inv-lbl">{{ t('admin.meetings.invite') }} <span class="req" aria-hidden="true">*</span> ({{ t('admin.common.selectedCount', { count: fmt.number(form.inviteeUserIds.length) }) }})</span>
                @for (u of directory(); track u.id) {
                  <button class="dir-row" type="button" (click)="toggleInvitee(u)" [attr.aria-pressed]="form.inviteeUserIds.includes(u.id)">
                    <span class="pick" aria-hidden="true">{{ form.inviteeUserIds.includes(u.id) ? '☑' : '☐' }}</span>
                    <span class="dot" [class]="u.presence" aria-hidden="true"></span>{{ u.displayName }}
                  </button>
                }
                @if (!directory().length) { <p class="muted pad">{{ t('admin.meetings.nobodyToInvite') }}</p> }
              </div>
            </div>
            <footer class="p-foot">
              <span class="err" role="alert">{{ formError() }}</span>
              <span class="foot-btns">
                <button type="button" class="btn secondary sm" (click)="closeForm()">{{ t('common.actions.cancel') }}</button>
                <button type="submit" class="btn primary sm" [class.btn-spin]="saving()" [disabled]="saving()">
                  {{ t(saving() ? 'admin.common.saving' : (editing() ? 'common.actions.save' : 'admin.meetings.schedule')) }}</button>
              </span>
            </footer>
          </form>
        </div>
      }
    </div>
  `,
  styles: [`
    .page { padding: var(--space-5); max-width: 960px; margin: 0 auto; }
    .head { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--space-3); flex-wrap: wrap; margin-bottom: var(--space-3); }
    .subtitle { margin: var(--space-1) 0 0; }
    .head-tools { display: flex; align-items: center; gap: var(--space-3); flex-wrap: wrap; }
    h2 { font-size: var(--text-xs); text-transform: uppercase; letter-spacing: .05em; color: var(--muted); margin: var(--space-5) 0 var(--space-2); }
    .seg { display: inline-flex; border: 1px solid var(--border); border-radius: var(--radius-md); overflow: hidden; }
    .seg-btn { background: var(--surface); color: var(--muted); border: none; padding: .4rem .8rem; font-size: var(--text-sm); cursor: pointer; }
    .seg-btn.on { background: var(--brand); color: var(--brand-text); }
    .seg-btn:focus-visible, .btn:focus-visible, .dir-row:focus-visible, .chip:focus-visible, .cal-date-btn:focus-visible { outline: none; box-shadow: var(--focus-ring); }
    .banner { margin-bottom: var(--space-3); }

    .cal { margin-top: var(--space-3); border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--surface); box-shadow: var(--shadow-sm); overflow: hidden; }
    .cal-head { display: flex; align-items: center; gap: var(--space-2); padding: .6rem .8rem; border-bottom: 1px solid var(--border); }
    .cal-head h2 { margin: 0; min-width: 10rem; text-align: center; font-size: var(--text-md); text-transform: none; letter-spacing: 0; color: var(--text-strong); }
    .cal-head .today { margin-left: auto; }
    .cal-grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); }
    .cal-dow { padding: .4rem; text-align: center; font-size: var(--text-xs); text-transform: uppercase; letter-spacing: .04em; color: var(--muted); border-bottom: 1px solid var(--border); background: var(--surface-2); }
    .cal-cell { display: flex; flex-direction: column; gap: .15rem; min-height: 92px; min-width: 0; padding: .3rem; border-right: 1px solid var(--border); border-bottom: 1px solid var(--border); color: var(--text); }
    .cal-cell:nth-child(7n+7) { border-right: 0; }
    .cal-cell:hover { background: var(--surface-2); }
    .cal-cell.other { opacity: .45; }
    .cal-cell.sel { background: var(--brand-soft); }
    .cal-date-btn { display: inline-flex; align-items: center; gap: .3rem; background: none; border: none; border-radius: var(--radius-sm); padding: .1rem .15rem; cursor: pointer; align-self: flex-start; }
    .cal-date { font-size: var(--text-xs); color: var(--muted); font-variant-numeric: tabular-nums; }
    .cal-cell.today .cal-date { background: var(--brand); color: var(--brand-text); border-radius: 99px; padding: 0 .35rem; font-weight: 700; }
    .cal-count { display: none; }
    .chip { display: block; font-size: .68rem; background: var(--brand-soft); color: var(--text); border-radius: 4px; padding: .05rem .25rem; text-align: left; cursor: pointer; border: 0; overflow: hidden; text-overflow: ellipsis; }
    .chip:hover { background: color-mix(in srgb, var(--brand) 28%, var(--surface)); }
    .chip.cancelled { text-decoration: line-through; opacity: .6; }
    .more { font-size: .66rem; color: var(--muted); background: none; border: none; cursor: pointer; text-align: left; padding: 0; }
    .day-filter { display: flex; align-items: center; gap: var(--space-2); margin-top: var(--space-3); font-size: var(--text-sm); color: var(--muted); }

    .loading-list { display: grid; gap: var(--space-2); margin-top: var(--space-4); }
    .sk-row { height: 64px; border-radius: var(--radius-lg); }
    .card-empty { margin-top: var(--space-4); border: 1px dashed var(--border-strong); border-radius: var(--radius-lg); }
    .card-empty strong { color: var(--text); }
    .empty-icon { font-size: 2.2rem; }

    .card { display: grid; grid-template-columns: 90px 1fr auto; gap: var(--space-3); align-items: center; cursor: pointer;
      padding: .75rem .9rem; margin-bottom: var(--space-2); transition: border-color var(--transition-fast), box-shadow var(--transition-fast); }
    .card:hover { border-color: var(--border-strong); box-shadow: var(--shadow-md); }
    .card.sel { border-color: var(--brand); }
    .card.cancelled { opacity: .65; }
    .card.cancelled .title { text-decoration: line-through; }
    .when { display: flex; flex-direction: column; font-variant-numeric: tabular-nums; }
    .when small { color: var(--muted); font-size: var(--text-xs); }
    .what { display: flex; flex-direction: column; gap: .15rem; min-width: 0; }
    .title { display: flex; align-items: center; flex-wrap: wrap; gap: .4rem; margin: 0; font-weight: 600; font-size: var(--text-base); }
    .desc, .people { color: var(--muted); font-size: var(--text-sm); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ops { display: flex; gap: .3rem; }
    .badge { text-transform: capitalize; }

    .panel.wide { width: min(620px, 94%); }
    .facts { display: grid; grid-template-columns: 8rem 1fr; gap: .5rem .75rem; margin: 0; }
    .facts dt { color: var(--muted); font-size: var(--text-sm); }
    .facts dd { margin: 0; font-size: var(--text-base); }
    .notes { white-space: pre-wrap; }
    .people-list { display: flex; flex-wrap: wrap; gap: .3rem; }
    .member { font-size: var(--text-sm); background: var(--surface-2); border: 1px solid var(--border); border-radius: 99px; padding: .1rem .5rem; }
    .link-row { display: flex; gap: .35rem; align-items: center; }
    .link-row .input { font-size: var(--text-xs); font-family: var(--font-mono); }
    .add-people, .invitees { display: flex; flex-direction: column; border: 1px solid var(--border); border-radius: var(--radius-md); max-height: 220px; overflow: auto; }
    .add-people { margin-top: .6rem; }
    .add-ops { display: flex; gap: .35rem; padding: .4rem .6rem; position: sticky; bottom: 0; background: var(--surface); border-top: 1px solid var(--border); }
    .p-foot.wrap { flex-wrap: wrap; justify-content: flex-start; }
    .push { margin-left: auto; }
    .dot { width: 9px; height: 9px; border-radius: 50%; display: inline-block; background: var(--faint); flex: none; }
    .dot.online { background: var(--success); } .dot.idle { background: var(--warning); }
    .chk { display: inline-flex; align-items: center; gap: .4rem; color: var(--muted); font-size: var(--text-sm); }
    .btn { display: inline-flex; align-items: center; gap: .4rem; border: 1px solid transparent; border-radius: var(--radius-sm); padding: .5rem .85rem; font-size: var(--text-base); cursor: pointer; }
    .btn.sm { padding: .4rem .75rem; font-size: var(--text-sm); } .btn.xs { padding: .25rem .6rem; font-size: var(--text-xs); }
    .btn.primary { background: var(--brand); color: var(--brand-text); }
    .btn.primary:hover:not(:disabled) { background: var(--brand-strong); }
    .btn.secondary { background: var(--surface); color: var(--text); border-color: var(--border-strong); }
    .btn.secondary:hover:not(:disabled) { background: var(--surface-2); }
    .btn.danger { background: transparent; color: var(--danger); border-color: var(--danger-border); }
    .btn.danger:hover:not(:disabled) { background: var(--danger-soft); }
    .btn:disabled { opacity: .5; cursor: default; }
    .overlay { position: fixed; inset: 0; z-index: 40; display: flex; align-items: center; justify-content: center; background: var(--overlay); backdrop-filter: blur(2px); padding: var(--space-2); }
    .panel { background: var(--surface); color: var(--text); border: 1px solid var(--border); border-radius: var(--radius-lg); box-shadow: var(--shadow-lg);
      width: min(540px, 94%); max-height: 90vh; display: flex; flex-direction: column; overflow: hidden; margin: 0; }
    .p-head, .p-foot { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); padding: .75rem 1rem; border-bottom: 1px solid var(--border); }
    .p-foot { border-bottom: none; border-top: 1px solid var(--border); }
    .p-title { margin: 0; font-size: var(--text-md); font-weight: 650; text-transform: none; letter-spacing: 0; color: var(--text-strong); min-width: 0; overflow-wrap: anywhere; }
    .p-body { overflow: auto; display: flex; flex-direction: column; gap: .75rem; }
    .f { display: flex; flex-direction: column; gap: .25rem; font-size: var(--text-sm); font-weight: 500; color: var(--muted); flex: 1; }
    .f.narrow { max-width: 110px; }
    .req { color: var(--danger); }
    .row { display: flex; gap: .6rem; }
    .lbl { font-size: var(--text-xs); font-weight: 600; color: var(--muted); padding: .45rem .6rem; border-bottom: 1px solid var(--border); position: sticky; top: 0; background: var(--surface); }
    .dir-row { display: flex; align-items: center; gap: .45rem; width: 100%; text-align: left; background: none; border: none; border-bottom: 1px solid var(--border); padding: .5rem .6rem; cursor: pointer; color: var(--text); font-size: var(--text-sm); }
    .dir-row:hover { background: var(--surface-2); }
    .dir-row[aria-pressed='true'] { background: var(--brand-soft); }
    .pick { width: 1rem; }
    .err { color: var(--danger); font-size: var(--text-sm); }
    .foot-btns { display: flex; gap: var(--space-2); margin-left: auto; }
    .muted { color: var(--muted); } .pad { padding: var(--space-4); }
    @media (max-width: 640px) {
      .page { padding: var(--space-4); }
      .card { grid-template-columns: 1fr; }
      .row { flex-direction: column; } .f.narrow { max-width: none; }
      .facts { grid-template-columns: 1fr; gap: .1rem; } .facts dd { margin-bottom: .5rem; }
      /* Day cells are too narrow for titles on a phone: show a count, tap the day for the list. */
      .cal-cell { min-height: 52px; } .chip, .more { display: none; }
      .cal-count { display: inline-block; min-width: 1rem; text-align: center; font-size: .62rem; font-weight: 700; background: var(--brand); color: var(--brand-text); border-radius: 99px; }
    }
  `],
})
export class MeetingsComponent {
  readonly api = inject(MeetingsService);
  readonly chat = inject(ChatService);
  readonly calls = inject(CallService);
  private route = inject(ActivatedRoute);
  private readonly i18n = inject(I18nService);
  /** Template shorthand; a method call (not a pure pipe) so a language switch re-renders in place. */
  protected readonly t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected readonly fmt = new LocaleFormat(this.i18n);

  meetings = signal<Meeting[]>([]);
  directory = signal<DirectoryUser[]>([]);
  threads = signal<Conversation[]>([]);
  formOpen = signal(false);
  editing = signal<Meeting | null>(null);
  error = signal<string | null>(null);
  formError = signal<string | null>(null);
  includePast = false;
  readonly loading = signal(false);
  /** The list itself failed — the banner offers a retry. */
  readonly loadFailed = signal(false);
  readonly saving = signal(false);
  /** A details-panel action (add, cancel, delete) is in flight. */
  readonly detailBusy = signal(false);
  readonly liveStatus = signal('');

  private readonly dialogClose = viewChild<ElementRef<HTMLButtonElement>>('dialogClose');
  private readonly formFirst = viewChild<ElementRef<HTMLInputElement>>('formFirst');
  /** Where focus goes back to when the panel or form closes. */
  private returnFocus: HTMLElement | null = null;

  /** The meeting whose details panel is open. */
  readonly selected = signal<Meeting | null>(null);
  readonly addingPeople = signal(false);
  readonly picked = signal<string[]>([]);
  readonly copied = signal(false);
  readonly detailError = signal<string | null>(null);

  /** Agenda (a list) or Calendar (a month grid); remembered between visits. */
  readonly view = signal<MeetingsView>(loadView());
  /** Which month the grid is showing, as the 1st of that month. */
  readonly month = signal(startOfMonth(new Date()));
  /** yyyy-mm-dd of the day clicked in the grid, which the agenda below then filters to. */
  readonly selectedDay = signal<string | null>(null);
  readonly alertsAsked = signal(false);

  /** Monday-first short weekday names in the active language (2024-01-01 was a Monday). */
  readonly weekdayNames = computed(() => {
    const f = new Intl.DateTimeFormat(this.fmt.locale, { weekday: 'short' });
    return Array.from({ length: 7 }, (_, i) => f.format(new Date(2024, 0, 1 + i)));
  });

  form: {
    title: string; description: string; localStart: string; durationMinutes: number;
    media: CallMedia; postSummary: boolean; conversationId: string; inviteeUserIds: string[];
  } = this.blankForm();

  /** Agenda grouped by local day, so the list reads like a calendar. */
  readonly grouped = computed(() => {
    const selected = this.selectedDay();
    const source = selected ? this.meetings().filter(m => dayKey(new Date(m.startsAt)) === selected) : this.meetings();
    const locale = this.fmt.locale;
    const groups = new Map<string, Meeting[]>();
    for (const m of source) {
      const day = new Date(m.startsAt).toLocaleDateString(locale,
        { weekday: 'short', day: 'numeric', month: 'short' });
      (groups.get(day) ?? groups.set(day, []).get(day)!).push(m);
    }
    return [...groups.entries()].map(([day, items]) => ({ day, items }));
  });

  readonly selectedDayLabel = computed(() => {
    const key = this.selectedDay();
    if (!key) return '';
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(this.fmt.locale, { weekday: 'long', day: 'numeric', month: 'long' });
  });

  readonly monthLabel = computed(() =>
    this.month().toLocaleDateString(this.fmt.locale, { month: 'long', year: 'numeric' }));

  /**
   * The month grid: six weeks starting on the Monday on or before the 1st, each cell carrying that
   * day's meetings. Built from local dates so a meeting lands on the day the user actually sees.
   */
  readonly monthCells = computed<MonthCell[]>(() => {
    const byDay = new Map<string, Meeting[]>();
    for (const m of this.meetings()) {
      const key = dayKey(new Date(m.startsAt));
      (byDay.get(key) ?? byDay.set(key, []).get(key)!).push(m);
    }

    const first = this.month();
    const cursor = new Date(first);
    // Monday-first: getDay() is 0 for Sunday, so shift it into 0..6 with Monday at 0.
    cursor.setDate(1 - ((first.getDay() + 6) % 7));

    const todayKey = dayKey(new Date());
    const cells: MonthCell[] = [];
    for (let i = 0; i < 42; i++) {
      const key = dayKey(cursor);
      cells.push({
        key,
        date: cursor.getDate(),
        inMonth: cursor.getMonth() === first.getMonth(),
        isToday: key === todayKey,
        items: (byDay.get(key) ?? []).slice().sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
      });
      cursor.setDate(cursor.getDate() + 1);
    }
    return cells;
  });

  /** Only offer the alerts button when the browser can be asked (not granted, not blocked). */
  readonly canAskForAlerts = computed(() =>
    !this.alertsAsked() && typeof Notification !== 'undefined' && Notification.permission === 'default');

  setView(view: MeetingsView): void {
    this.view.set(view);
    localStorage.setItem(VIEW_KEY, view);
    // The calendar shows a whole month, which usually means past days too.
    if (view === 'calendar' && !this.includePast) { this.includePast = true; this.load(); }
    if (view === 'agenda') this.selectedDay.set(null);
  }

  shiftMonth(delta: number): void {
    const next = new Date(this.month());
    next.setMonth(next.getMonth() + delta);
    this.month.set(startOfMonth(next));
    this.selectedDay.set(null);
  }

  goToday(): void {
    this.month.set(startOfMonth(new Date()));
    this.selectedDay.set(dayKey(new Date()));
  }

  /** Spoken name of a grid day, e.g. "Tuesday 3 March, 2 meetings". */
  dayLabel(cell: MonthCell): string {
    const [y, m, d] = cell.key.split('-').map(Number);
    const name = new Date(y, m - 1, d).toLocaleDateString(this.fmt.locale, { weekday: 'long', day: 'numeric', month: 'long' });
    const n = cell.items.length;
    const today = cell.isToday ? ` (${this.t('admin.common.todayLower')})` : '';
    const count = n === 0 ? this.t('admin.meetings.countNone')
      : this.t(n === 1 ? 'admin.meetings.countOne' : 'admin.meetings.countMany', { count: this.fmt.number(n) });
    return `${name}${today}, ${count}`;
  }

  statusLabel(status: string): string {
    return ['scheduled', 'started', 'cancelled', 'ended'].includes(status) ? this.t('admin.meetings.status.' + status) : status;
  }

  statusTone(status: string): string {
    if (status === 'started') return 'ok';
    if (status === 'cancelled') return 'neutral';
    return 'info';
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.formOpen()) this.closeForm();
    else if (this.selected()) this.closeDetails();
  }

  private restoreFocus(): void {
    const target = this.returnFocus;
    this.returnFocus = null;
    if (target?.isConnected) setTimeout(() => target.focus());
  }

  selectDay(key: string): void {
    this.selectedDay.update(current => (current === key ? null : key));
  }

  /** Asks for notification permission — must be from a click, which is why it's a button. */
  async enableAlerts(): Promise<void> {
    this.alertsAsked.set(true);
    try { await Notification.requestPermission(); } catch { /* denied or unsupported */ }
  }

  constructor() {
    // Runs once on init, then whenever the hub reports a meeting changed (created, edited, cancelled).
    effect(() => { this.chat.meetingsDirty(); this.load(); });
    // A transient error clears itself after a few seconds (load failures stay up with Retry).
    effect(onCleanup => {
      if (!this.error() || this.loadFailed()) return;
      const timer = setTimeout(() => this.error.set(null), ERROR_TOAST_MS);
      onCleanup(() => clearTimeout(timer));
    });

    // ?meeting=<id> is the shareable meeting link: open that meeting's details straight away.
    const shared = this.route.snapshot.queryParamMap.get('meeting');
    if (shared) {
      this.api.get(shared).subscribe({
        next: m => this.open(m),
        error: () => this.error.set(this.t('admin.meetings.err.unavailable')),
      });
    }
  }

  // ---- Details panel ----

  open(meeting: Meeting, event?: Event): void {
    if (event?.currentTarget instanceof HTMLElement) {
      // A click on the card itself returns focus to its Details button, the card's keyboard stop.
      const target = event.currentTarget;
      this.returnFocus = target.tagName === 'ARTICLE'
        ? target.querySelector<HTMLElement>('.ops .btn.secondary') : target;
    }
    setTimeout(() => this.dialogClose()?.nativeElement.focus());
    this.detailError.set(null);
    this.addingPeople.set(false);
    this.picked.set([]);
    this.copied.set(false);
    this.selected.set(meeting);
    // Load the people list once, so "add participants" is ready without another click.
    if (!this.directory().length) {
      this.chat.directory().subscribe({ next: d => this.directory.set(d), error: () => {} });
    }
  }

  closeDetails(): void {
    this.selected.set(null);
    this.addingPeople.set(false);
    this.picked.set([]);
    if (!this.formOpen()) this.restoreFocus();
  }

  endOf(m: Meeting): Date {
    return new Date(new Date(m.startsAt).getTime() + m.durationMinutes * 60_000);
  }

  /** People not already on the invite list — what the add-participants picker offers. */
  addableFor(m: Meeting): DirectoryUser[] {
    const invited = new Set([...m.invitees.map(i => i.id), m.ownerUserId]);
    return this.directory().filter(u => !invited.has(u.id));
  }

  togglePick(u: DirectoryUser): void {
    this.picked.update(list => list.includes(u.id) ? list.filter(id => id !== u.id) : [...list, u.id]);
  }

  addPeople(m: Meeting): void {
    const ids = this.picked();
    if (!ids.length || this.detailBusy()) return;
    this.detailBusy.set(true);
    this.api.addInvitees(m.id, ids).subscribe({
      next: updated => {
        this.detailBusy.set(false);
        this.liveStatus.set(this.t(ids.length === 1 ? 'admin.meetings.addedOne' : 'admin.meetings.addedMany', { count: this.fmt.number(ids.length) }));
        this.picked.set([]);
        this.selected.set(updated);
        this.load();
      },
      error: (e: HttpErrorResponse) => { this.detailBusy.set(false); this.detailError.set(e.error?.error ?? this.t('admin.meetings.err.add')); },
    });
  }

  async copyLink(m: Meeting): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.api.linkFor(m.id));
      this.copied.set(true);
      this.liveStatus.set(this.t('admin.meetings.linkCopied'));
      setTimeout(() => this.copied.set(false), 2500);
    } catch {
      // Clipboard blocked (insecure context or permission) — the field is selectable as a fallback.
      this.detailError.set(this.t('admin.meetings.err.copy'));
    }
  }

  selectAll(event: Event): void {
    (event.target as HTMLInputElement).select();
  }

  remove(m: Meeting): void {
    if (!confirm(this.t('admin.meetings.confirmDelete', { title: m.title }))) return;
    this.detailBusy.set(true);
    this.api.delete(m.id).subscribe({
      next: () => { this.detailBusy.set(false); this.liveStatus.set(this.t('admin.meetings.deleted')); this.closeDetails(); this.load(); },
      error: () => { this.detailBusy.set(false); this.detailError.set(this.t('admin.meetings.err.delete')); },
    });
  }

  load(): void {
    this.loading.set(true);
    this.loadFailed.set(false);
    this.error.set(null);
    this.api.list(this.includePast).subscribe({
      next: m => { this.meetings.set(m); this.loading.set(false); },
      error: () => {
        this.loading.set(false);
        this.loadFailed.set(true);
        this.error.set(this.t('admin.meetings.err.load'));
      },
    });
  }

  inviteeNames(m: Meeting): string {
    return m.invitees.map(i => i.displayName).join(', ');
  }

  openForm(meeting?: Meeting, event?: Event): void {
    if (event?.currentTarget instanceof HTMLElement) this.returnFocus = event.currentTarget;
    this.formError.set(null);
    this.saving.set(false);
    this.selected.set(null); // the form takes over from the details panel
    this.editing.set(meeting ?? null);
    this.form = meeting ? this.formFrom(meeting) : this.blankForm();
    this.formOpen.set(true);
    setTimeout(() => this.formFirst()?.nativeElement.focus());
    this.chat.directory().subscribe({ next: d => this.directory.set(d), error: () => {} });
    this.chat.conversations().subscribe({
      next: c => this.threads.set(c.filter(t => t.status === 'accepted')),
      error: () => {},
    });
  }

  toggleInvitee(u: DirectoryUser): void {
    const list = this.form.inviteeUserIds;
    this.form.inviteeUserIds = list.includes(u.id) ? list.filter(id => id !== u.id) : [...list, u.id];
  }

  closeForm(): void {
    if (this.saving()) return;
    this.formOpen.set(false);
    this.restoreFocus();
  }

  save(): void {
    if (this.saving()) return;
    const payload = this.toPayload();
    if (!payload) return;
    this.formError.set(null);
    this.saving.set(true);
    const editing = this.editing();
    const request = editing ? this.api.update(editing.id, payload) : this.api.create(payload);
    request.subscribe({
      next: () => {
        this.saving.set(false);
        this.liveStatus.set(this.t(editing ? 'admin.meetings.updated' : 'admin.meetings.scheduled'));
        this.closeForm();
        this.load();
      },
      error: (e: HttpErrorResponse) => { this.saving.set(false); this.formError.set(e.error?.error ?? this.t('admin.meetings.err.save')); },
    });
  }

  cancel(m: Meeting): void {
    if (!confirm(this.t('admin.meetings.confirmCancel', { title: m.title }))) return;
    this.detailBusy.set(true);
    this.api.cancel(m.id).subscribe({
      next: () => { this.detailBusy.set(false); this.liveStatus.set(this.t('admin.meetings.cancelled')); this.closeDetails(); this.load(); },
      error: () => { this.detailBusy.set(false); this.detailError.set(this.t('admin.meetings.err.cancel')); },
    });
  }

  join(m: Meeting): void {
    this.chat.meetingReminder.set(null);
    this.closeDetails();
    void this.calls.joinMeeting(m.id, m.media);
  }

  private blankForm() {
    // Default to the next half hour, which is what people almost always want.
    const start = new Date();
    start.setMinutes(start.getMinutes() + 30 - (start.getMinutes() % 30), 0, 0);
    return {
      title: '', description: '', localStart: toLocalInput(start), durationMinutes: 30,
      media: 'video' as CallMedia, postSummary: true, conversationId: '', inviteeUserIds: [] as string[],
    };
  }

  private formFrom(m: Meeting) {
    return {
      title: m.title,
      description: m.description ?? '',
      localStart: toLocalInput(new Date(m.startsAt)),
      durationMinutes: m.durationMinutes,
      media: m.media,
      postSummary: m.postSummary,
      conversationId: m.conversationId ?? '',
      inviteeUserIds: m.invitees.map(i => i.id),
    };
  }

  private toPayload(): SaveMeeting | null {
    const title = this.form.title.trim();
    if (!title) { this.formError.set(this.t('admin.meetings.err.title')); return null; }
    const start = new Date(this.form.localStart);
    if (Number.isNaN(start.getTime())) { this.formError.set(this.t('admin.meetings.err.start')); return null; }
    if (!this.form.inviteeUserIds.length) { this.formError.set(this.t('admin.meetings.err.invitees')); return null; }

    return {
      title,
      description: this.form.description.trim() || null,
      startsAt: start.toISOString(), // the API expects a UTC instant
      durationMinutes: Number(this.form.durationMinutes) || 30,
      media: this.form.media,
      postSummary: this.form.postSummary,
      inviteeUserIds: this.form.inviteeUserIds,
      conversationId: this.form.conversationId || null,
    };
  }
}

/** `datetime-local` wants a local-time string with no zone, so build it from the local parts. */
function toLocalInput(date: Date): string {
  return `${dayKey(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Local yyyy-mm-dd — the grid's cell key. Never use toISOString here: that would shift the day. */
function dayKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function startOfMonth(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function loadView(): MeetingsView {
  return localStorage.getItem(VIEW_KEY) === 'calendar' ? 'calendar' : 'agenda';
}
