import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink, ActivatedRoute } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { BrandDataTableComponent, BrandModalComponent, BrandTableColumn } from '@keshavsingh3197/web-ui';
import { RbacService } from '../../core/services/rbac.service';
import { I18nService } from '../../core/services/i18n.service';
import { UsersService } from '../../core/services/users.service';
import { scopedRoleKeys } from '../../core/services/rbac-scope.util';
import {
  CustomRoleView,
  EffectiveAccess,
  GroupView,
  PermissionCatalogItem,
  UpsertGroupRequest,
  WebsiteAccessOption,
} from '../../core/models/rbac.models';
import { UserListItem } from '../../core/models/user.models';
import { LoadingStateComponent } from '../../shared/loading-state.component';
import { FocusReturn, focusById } from '../../shared/focus-return';

/**
 * User group management (Admin only). A group grants its members every permission and website
 * access carried by its assigned custom roles — an alternative to assigning roles per user.
 */
@Component({
  selector: 'app-groups',
  imports: [FormsModule, RouterLink, BrandDataTableComponent, BrandModalComponent, LoadingStateComponent],
  template: `
    <div class="page">
      <header class="page-head">
        <div>
          <h1 class="page-title">{{ t('admin.groups.title') }}</h1>
          <p class="subtitle">{{ t('admin.groups.subtitle') }}</p>
        </div>
        <button class="btn-primary" type="button" (click)="startCreate()">+ {{ t('admin.groups.new') }}</button>
      </header>

      @if (appFilter(); as app) {
        <div class="scope-chip">
          <span>{{ t('admin.rbac.scopedTo') }} <strong>{{ app }}</strong></span>
          <a routerLink="/groups" [attr.aria-label]="t('admin.rbac.clearScope')">{{ t('common.actions.clear') }}</a>
        </div>
      }

      <div aria-live="polite" aria-atomic="true">
        @if (message()) {
          <div class="banner" [class.ok]="ok()">
            <span class="grow">{{ message() }}</span>
            <button class="btn-link dismiss" type="button" [attr.aria-label]="t('common.actions.dismissMessage')" (click)="message.set(null)">✕</button>
          </div>
        }
      </div>

      <brand-modal [open]="showForm()" [heading]="editId() ? t('admin.groups.edit') : t('admin.groups.new')" (closed)="cancel()">
        <form (ngSubmit)="save()" novalidate>
          <div class="grid">
            <div class="field">
              <label class="field-label" for="g-name">{{ t('common.label.name') }} <span class="req" aria-hidden="true">*</span></label>
              <input id="g-name" class="input" type="text" name="fName" [(ngModel)]="fName" #fNameCtl="ngModel" required
                     [attr.aria-invalid]="fNameCtl.touched && !fName.trim()" aria-describedby="g-name-err" />
              @if (fNameCtl.touched && !fName.trim()) { <span id="g-name-err" class="field-error">{{ t('common.validation.nameRequired') }}</span> }
            </div>
            <div class="field wide">
              <label class="field-label" for="g-desc">{{ t('common.label.description') }} <span class="opt">({{ t('common.label.optional') }})</span></label>
              <input id="g-desc" class="input" type="text" name="fDesc" [(ngModel)]="fDesc" />
            </div>
          </div>
          <fieldset class="chips section">
            <legend>{{ t('admin.groups.rolesGranted') }}</legend>
            @for (r of roles(); track r.id) {
              <label class="chk"><input type="checkbox" [checked]="fRoleKeys.has(r.key)" (change)="toggleRole(r.key)" /> {{ r.name }}</label>
            }
            @if (!roles().length) { <span class="muted">{{ t('admin.groups.noRoles') }}</span> }
          </fieldset>
          <div class="section family">
            <label class="chk">
              <input type="checkbox" name="fFamilyCircle" [(ngModel)]="fFamilyCircle" aria-describedby="g-family-hint" /> {{ t('admin.groups.familyCircle') }}
            </label>
            <p id="g-family-hint" class="hint">{{ t('admin.groups.familyHint') }}</p>
          </div>
          @if (message() && !ok()) { <div class="banner" role="alert">{{ message() }}</div> }
          <div class="form-actions">
            <button class="btn-primary" [class.btn-spin]="busy()" type="submit" [disabled]="busy() || !fName.trim()">
              {{ busy() ? t('common.state.saving') : (editId() ? t('admin.groups.save') : t('admin.groups.create')) }}
            </button>
            <button class="btn-secondary" type="button" (click)="cancel()">{{ t('common.actions.cancel') }}</button>
          </div>
        </form>
      </brand-modal>

      @if (loading()) {
        <app-loading-state mode="table" [count]="4" [title]="t('admin.groups.loading')" />
      } @else if (loadError()) {
        <div class="card state" role="alert">
          <strong>{{ t('admin.groups.loadFailed') }}</strong>
          <span class="muted">{{ loadError() }}</span>
          <button class="btn-secondary" type="button" (click)="reload()">{{ t('common.actions.retry') }}</button>
        </div>
      } @else {
        <brand-data-table [columns]="columns()" [rows]="visibleGroups()" [trackBy]="trackById"
                           [searchPlaceholder]="t('admin.groups.search')">
          <ng-template let-g>
            <tr [class.open]="accessId() === g.id || membersId() === g.id">
              <td>
                <strong>{{ g.name }}</strong>
                @if (g.description) { <span class="desc">{{ g.description }}</span> }
              </td>
              <td>
                <span class="badges">
                  @for (k of g.roleKeys; track k) { <span class="badge">{{ roleName(k) }}</span> }
                  @if (!g.roleKeys.length) { <span class="faint">—</span> }
                </span>
              </td>
              <td class="num">{{ g.memberUserIds.length }}</td>
              <td>@if (g.isFamilyCircle) { <span class="status info">{{ t('admin.groups.familyCircle') }}</span> } @else { <span class="faint">—</span> }</td>
              <td class="row-actions">
                <button class="btn-link" type="button" [attr.aria-expanded]="accessId() === g.id" [attr.aria-controls]="'group-access-' + g.id"
                        [attr.aria-label]="t(accessId() === g.id ? 'admin.rbac.hideAccessAria' : 'admin.rbac.viewAccessAria', { name: g.name })" (click)="toggleAccess(g)">{{ accessId() === g.id ? t('admin.groups.hideAccess') : t('admin.groups.access') }}</button>
                <button class="btn-link" type="button" [attr.aria-expanded]="membersId() === g.id" [attr.aria-controls]="'group-members-' + g.id"
                        [attr.aria-label]="t('admin.groups.membersOf', { name: g.name })" (click)="toggleMembers(g)">{{ t('admin.groups.members') }}</button>
                <button class="btn-link" type="button" [attr.aria-label]="t('admin.groups.editAria', { name: g.name })" (click)="startEdit(g)">{{ t('common.actions.edit') }}</button>
                <button class="btn-link danger" type="button" [disabled]="busy()" [attr.aria-label]="t('admin.groups.deleteAria', { name: g.name })" (click)="remove(g)">{{ t('common.actions.delete') }}</button>
              </td>
            </tr>
            @if (accessId() === g.id) {
              <tr class="view-row" [id]="'group-access-' + g.id"><td colspan="5">
                <div class="view-panel" aria-live="polite">
                  @if (previewLoading()) {
                    <app-loading-state mode="inline" [compact]="true" [title]="t('admin.groups.loadingAccess')" />
                  } @else if (previewError()) {
                    <div class="row">
                      <span class="muted">{{ t('admin.groups.accessFailed') }}</span>
                      <button class="btn-secondary btn-sm" type="button" (click)="loadPreview(g)">{{ t('common.actions.retry') }}</button>
                    </div>
                  } @else if (preview(); as pv) {
                    <div class="grant-card">
                      <strong>{{ t('admin.rbac.adminThisApp') }}</strong>
                      <div class="grant-perms">
                        @for (p of pv.adminPermissions; track p) { <span class="badge">{{ permissionLabel(p) }}</span> }
                        @if (!pv.adminPermissions.length) { <span class="muted">{{ t('admin.groups.noAdminAccess') }}</span> }
                      </div>
                    </div>
                    @for (s of pv.siteAccess; track s.websiteKey) {
                      <div class="grant-card">
                        <strong>{{ siteName(s.websiteKey) }}</strong>
                        <div class="grant-perms">
                          @for (p of s.permissions; track p) { <span class="badge">{{ permissionLabel(p) }}</span> }
                        </div>
                      </div>
                    }
                    @if (!pv.siteAccess.length) { <span class="muted">{{ t('admin.groups.noOtherAccess') }}</span> }
                  }
                </div>
              </td></tr>
            }
            @if (membersId() === g.id) {
              <tr class="edit-row" [id]="'group-members-' + g.id"><td colspan="5">
                <div class="edit-panel">
                  <ul class="chips members" [attr.aria-label]="t('admin.groups.membersOf', { name: g.name })">
                    @for (uid of g.memberUserIds; track uid) {
                      <li class="member">
                        {{ userName(uid) }}
                        <button class="rm" type="button" [disabled]="busy()" [attr.aria-label]="t('admin.groups.removeMemberAria', { user: userName(uid), group: g.name })" (click)="removeMember(g, uid)">✕</button>
                      </li>
                    }
                    @if (!g.memberUserIds.length) { <li class="muted">{{ t('admin.groups.noMembers') }}</li> }
                  </ul>
                  <div class="add-member">
                    <label class="sr-only" [attr.for]="'add-user-' + g.id">{{ t('admin.groups.addUserTo', { group: g.name }) }}</label>
                    <select class="input sm" [id]="'add-user-' + g.id" [(ngModel)]="addUserId" name="addUser">
                      <option value="">{{ t('admin.groups.addUser') }}</option>
                      @for (u of availableUsers(g); track u.id) {
                        <option [value]="u.id">{{ u.displayName }} ({{ u.email }})</option>
                      }
                    </select>
                    <button class="btn-secondary" [class.btn-spin]="busy()" type="button" [disabled]="!addUserId || busy()" (click)="addMember(g)">{{ t('common.actions.add') }}</button>
                  </div>
                </div>
              </td></tr>
            }
          </ng-template>
          <span table-empty>
            @if (groups().length) { {{ t('admin.groups.emptyFiltered') }} } @else { {{ t('admin.groups.empty') }} }
          </span>
        </brand-data-table>
      }
    </div>
  `,
  styles: [`
    .page { display: grid; gap: var(--space-4); }
    .page-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: var(--space-3); }
    .subtitle { margin: var(--space-1) 0 0; max-width: 70ch; }
    .scope-chip { display: flex; align-items: center; gap: var(--space-2); padding: var(--space-2) var(--space-3); border: 1px solid var(--brand-border); border-radius: var(--radius-md); background: var(--brand-soft); color: var(--text); font-size: var(--text-sm); }
    .scope-chip a { margin-left: auto; font-weight: 600; }
    .dismiss { color: inherit; padding: 0 var(--space-1); }
    .state { display: grid; justify-items: center; gap: var(--space-2); padding: var(--space-6) var(--space-4); text-align: center; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: var(--space-3); }
    .field.wide { grid-column: 1 / -1; }
    .req { color: var(--danger); }
    .opt { color: var(--faint); font-weight: 400; }
    .field-error { display: block; margin-top: var(--space-1); color: var(--danger); font-size: var(--text-sm); }
    .section { margin: var(--space-4) 0 0; }
    .chips { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-4); padding: 0; border: 0; min-width: 0; list-style: none; }
    .chips legend { width: 100%; padding: 0; margin-bottom: var(--space-2); color: var(--muted); font-size: var(--text-sm); font-weight: 600; }
    .family .hint { margin: var(--space-1) 0 0 1.6rem; }
    .form-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-4); }
    .section + .banner { margin-top: var(--space-4); }
    td { padding: 0.6rem 0.75rem; border-bottom: 1px solid var(--border); color: var(--text); font-size: var(--text-base); vertical-align: middle; }
    .desc { display: block; color: var(--muted); font-size: var(--text-sm); max-width: 40ch; }
    .badges { display: inline-flex; flex-wrap: wrap; gap: var(--space-1); }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .row-actions { text-align: right; white-space: nowrap; }
    .row-actions .btn-link { padding: var(--space-1) var(--space-2); }
    tr.open td, .edit-row td, .view-row td { background: var(--surface-2); }
    .edit-panel { display: flex; flex-direction: column; gap: var(--space-3); }
    .members { margin: 0; gap: var(--space-2); }
    .member { display: inline-flex; align-items: center; gap: var(--space-1); padding: 0.1rem 0.15rem 0.1rem 0.6rem; border: 1px solid var(--border); border-radius: var(--radius-pill); background: var(--surface); color: var(--text); font-size: var(--text-sm); }
    .member .rm { display: inline-grid; place-items: center; width: 1.6rem; height: 1.6rem; border: 0; border-radius: 50%; background: none; color: var(--muted); cursor: pointer; font-size: var(--text-xs); }
    .member .rm:hover:not(:disabled) { background: var(--danger-soft); color: var(--danger); }
    .view-panel { display: flex; flex-direction: column; gap: var(--space-2); }
    .grant-card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-md); padding: var(--space-2) var(--space-3); }
    .grant-card strong { display: block; margin-bottom: var(--space-1); font-size: var(--text-base); }
    .grant-perms { display: flex; flex-wrap: wrap; gap: var(--space-1); }
    .add-member { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
    .add-member select { max-width: 100%; min-width: 14rem; }
    .muted { font-size: var(--text-sm); }
    @media (max-width: 560px) { .page-head > .btn-primary { width: 100%; } .add-member select { min-width: 0; flex: 1; } }
  `]
})
export class GroupsComponent implements OnInit {
  private api = inject(RbacService);
  readonly i18n = inject(I18nService);
  private usersApi = inject(UsersService);
  private route = inject(ActivatedRoute);
  private readonly focus = new FocusReturn();

  readonly groups = signal<GroupView[]>([]);
  readonly roles = signal<CustomRoleView[]>([]);
  /** Set from the `?app=` query param when reached via a Websites-page drill-through link. */
  readonly appFilter = signal<string | null>(null);
  readonly visibleGroups = computed(() => {
    const app = this.appFilter();
    if (!app) return this.groups();
    const keys = scopedRoleKeys(this.roles(), app);
    return this.groups().filter(g => g.roleKeys.some(k => keys.has(k)));
  });
  readonly users = signal<UserListItem[]>([]);
  readonly adminPermItems = signal<PermissionCatalogItem[]>([]);
  readonly siteActionItems = signal<PermissionCatalogItem[]>([]);
  readonly websites = signal<WebsiteAccessOption[]>([]);
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly busy = signal(false);
  readonly message = signal<string | null>(null);
  readonly ok = signal(false);

  readonly showForm = signal(false);
  readonly editId = signal<string | null>(null);
  readonly membersId = signal<string | null>(null);
  readonly accessId = signal<string | null>(null);
  readonly preview = signal<EffectiveAccess | null>(null);
  readonly previewLoading = signal(false);
  readonly previewError = signal(false);
  addUserId = '';
  fName = ''; fDesc = ''; fFamilyCircle = false;
  readonly fRoleKeys = new Set<string>();

  /** A computed so the headers (and the filter values) follow a language switch without a reload. */
  readonly columns = computed<BrandTableColumn<GroupView>[]>(() => [
    { key: 'name', label: this.t('common.label.name'), value: g => g.name, sortable: true },
    { key: 'roles', label: this.t('admin.users.col.roles'), value: g => g.roleKeys.map(k => this.roleName(k)).join(', '), filterable: true },
    { key: 'members', label: this.t('admin.groups.members'), value: g => g.memberUserIds.length, sortable: true, align: 'right' },
    { key: 'family', label: this.t('admin.groups.col.family'), value: g => g.isFamilyCircle ? this.t('admin.groups.familyCircle') : '', filterable: true },
    { key: 'actions', label: this.t('common.label.actions'), align: 'right' },
  ]);

  t(key: string, params?: Record<string, string | number>): string { return this.i18n.t(key, params); }

  trackById = (g: GroupView) => g.id;

  ngOnInit(): void {
    this.appFilter.set(this.route.snapshot.queryParamMap.get('app'));
    this.reload();
    // A failed lookup leaves an empty picker, so say why instead of implying none exist.
    this.api.listRoles().subscribe({ next: r => this.roles.set(r), error: (err: HttpErrorResponse) => this.fail(err, this.t('admin.groups.err.loadRoles')) });
    this.usersApi.list().subscribe({ next: u => this.users.set(u), error: (err: HttpErrorResponse) => this.fail(err, this.t('admin.groups.err.loadUsers')) });
    this.api.catalog().subscribe({
      next: c => { this.adminPermItems.set(c.adminPermissions); this.siteActionItems.set(c.siteActions); this.websites.set(c.websites); },
      error: (err: HttpErrorResponse) => this.fail(err, this.t('admin.groups.err.loadCatalog')),
    });
  }

  reload(): void {
    // Only the first load blanks the table; a refresh after a save keeps the rows on screen.
    this.loading.set(this.groups().length === 0);
    this.loadError.set(null);
    this.api.listGroups().subscribe({
      next: g => { this.groups.set(g); this.loading.set(false); },
      error: (err: HttpErrorResponse) => {
        this.loading.set(false);
        if (!this.groups().length) this.loadError.set(this.reason(err, this.t('common.error.checkConnection')));
        else this.fail(err, this.t('admin.groups.loadFailedShort'));
      },
    });
  }

  /** A role's display name for the table; falls back to its key while roles are still loading. */
  roleName(key: string): string {
    return this.roles().find(r => r.key === key)?.name ?? key;
  }

  userName(id: string): string {
    return this.users().find(u => u.id === id)?.displayName ?? id;
  }

  siteName(key: string): string {
    if (key === 'admin') return this.t('admin.rbac.adminThisApp');
    if (key === '*') return this.t('admin.rbac.allOtherWebsites');
    return this.websites().find(w => w.key === key)?.name ?? key;
  }

  permissionLabel(key: string): string {
    return this.adminPermItems().find(p => p.key === key)?.label
      ?? this.siteActionItems().find(p => p.key === key)?.label
      ?? key;
  }

  toggleAccess(g: GroupView): void {
    if (this.accessId() === g.id) { this.accessId.set(null); return; }
    this.accessId.set(g.id);
    this.loadPreview(g);
  }

  loadPreview(g: GroupView): void {
    this.preview.set(null);
    this.previewError.set(false);
    this.previewLoading.set(true);
    this.api.previewAccess(g.roleKeys).subscribe({
      next: p => { this.previewLoading.set(false); this.preview.set(p); },
      error: () => { this.previewLoading.set(false); this.previewError.set(true); },
    });
  }

  availableUsers(g: GroupView): UserListItem[] {
    return this.users().filter(u => !g.memberUserIds.includes(u.id));
  }

  toggleRole(key: string): void { if (this.fRoleKeys.has(key)) this.fRoleKeys.delete(key); else this.fRoleKeys.add(key); }

  startCreate(): void {
    if (this.showForm() && !this.editId()) { this.showForm.set(false); return; }
    this.editId.set(null);
    this.fName = ''; this.fDesc = ''; this.fFamilyCircle = false; this.fRoleKeys.clear();
    this.message.set(null);
    this.focus.capture();
    this.showForm.set(true);
    focusById('g-name');
  }

  startEdit(g: GroupView): void {
    this.editId.set(g.id);
    this.fName = g.name; this.fDesc = g.description ?? ''; this.fFamilyCircle = g.isFamilyCircle;
    this.fRoleKeys.clear(); g.roleKeys.forEach(k => this.fRoleKeys.add(k));
    this.message.set(null);
    this.focus.capture();
    this.showForm.set(true);
    focusById('g-name');
  }

  cancel(): void {
    if (!this.showForm()) return;
    this.showForm.set(false); this.editId.set(null);
    this.focus.restore();
  }

  save(): void {
    if (!this.fName.trim()) return;
    const req: UpsertGroupRequest = {
      name: this.fName.trim(),
      description: this.fDesc.trim() || null,
      roleKeys: [...this.fRoleKeys],
      isFamilyCircle: this.fFamilyCircle,
    };
    this.busy.set(true);
    const editing = !!this.editId();
    const obs = editing ? this.api.updateGroup(this.editId()!, req) : this.api.createGroup(req);
    obs.subscribe({
      next: () => { this.busy.set(false); this.cancel(); this.succeed(this.t(editing ? 'admin.groups.updated' : 'admin.groups.created', { name: req.name })); this.reload(); },
      error: (err: HttpErrorResponse) => { this.busy.set(false); this.fail(err, this.t('admin.groups.saveFailed')); },
    });
  }

  remove(g: GroupView): void {
    if (!confirm(this.t('admin.groups.confirmDelete', { name: g.name, n: g.memberUserIds.length }))) return;
    this.busy.set(true);
    this.api.deleteGroup(g.id).subscribe({
      next: () => { this.busy.set(false); this.succeed(this.t('admin.groups.deleted', { name: g.name })); this.reload(); },
      error: (err: HttpErrorResponse) => { this.busy.set(false); this.fail(err, this.t('admin.groups.deleteFailed')); },
    });
  }

  toggleMembers(g: GroupView): void {
    this.membersId.set(this.membersId() === g.id ? null : g.id);
    this.addUserId = '';
  }

  addMember(g: GroupView): void {
    if (!this.addUserId) return;
    this.busy.set(true);
    this.api.addMember(g.id, this.addUserId).subscribe({
      next: () => { this.busy.set(false); this.succeed(this.t('admin.groups.memberAdded', { user: this.userName(this.addUserId), group: g.name })); this.addUserId = ''; this.reload(); },
      error: (err: HttpErrorResponse) => { this.busy.set(false); this.fail(err, this.t('admin.groups.addFailed')); },
    });
  }

  removeMember(g: GroupView, userId: string): void {
    if (!confirm(this.t('admin.groups.confirmRemoveMember', { user: this.userName(userId), group: g.name }))) return;
    this.busy.set(true);
    this.api.removeMember(g.id, userId).subscribe({
      next: () => { this.busy.set(false); this.succeed(this.t('admin.groups.memberRemoved', { user: this.userName(userId), group: g.name })); this.reload(); },
      error: (err: HttpErrorResponse) => { this.busy.set(false); this.fail(err, this.t('admin.groups.removeFailed')); },
    });
  }

  private succeed(msg: string): void { this.ok.set(true); this.message.set(msg); }
  private fail(err: HttpErrorResponse, fallback: string): void {
    this.ok.set(false);
    this.message.set(this.reason(err, fallback));
  }
  private reason(err: HttpErrorResponse, fallback: string): string {
    return typeof err.error?.error === 'string' ? err.error.error : fallback;
  }
}
