import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink, ActivatedRoute } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { BrandDataTableComponent, BrandModalComponent, BrandTableColumn } from '@keshavsingh3197/web-ui';
import { RbacService } from '../../core/services/rbac.service';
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
          <h1 class="page-title">Groups</h1>
          <p class="subtitle">A group gives every member the access carried by its roles — an alternative to assigning roles one user at a time.</p>
        </div>
        <button class="btn-primary" type="button" (click)="startCreate()">+ New group</button>
      </header>

      @if (appFilter(); as app) {
        <div class="scope-chip">
          <span>Scoped to website: <strong>{{ app }}</strong></span>
          <a routerLink="/groups" aria-label="Clear website scope">Clear</a>
        </div>
      }

      <div aria-live="polite" aria-atomic="true">
        @if (message()) {
          <div class="banner" [class.ok]="ok()">
            <span class="grow">{{ message() }}</span>
            <button class="btn-link dismiss" type="button" aria-label="Dismiss message" (click)="message.set(null)">✕</button>
          </div>
        }
      </div>

      <brand-modal [open]="showForm()" [heading]="editId() ? 'Edit group' : 'New group'" (closed)="cancel()">
        <form (ngSubmit)="save()" novalidate>
          <div class="grid">
            <div class="field">
              <label class="field-label" for="g-name">Name <span class="req" aria-hidden="true">*</span></label>
              <input id="g-name" class="input" type="text" name="fName" [(ngModel)]="fName" #fNameCtl="ngModel" required
                     [attr.aria-invalid]="fNameCtl.touched && !fName.trim()" aria-describedby="g-name-err" />
              @if (fNameCtl.touched && !fName.trim()) { <span id="g-name-err" class="field-error">Name is required.</span> }
            </div>
            <div class="field wide">
              <label class="field-label" for="g-desc">Description <span class="opt">(optional)</span></label>
              <input id="g-desc" class="input" type="text" name="fDesc" [(ngModel)]="fDesc" />
            </div>
          </div>
          <fieldset class="chips section">
            <legend>Roles granted to members</legend>
            @for (r of roles(); track r.id) {
              <label class="chk"><input type="checkbox" [checked]="fRoleKeys.has(r.key)" (change)="toggleRole(r.key)" /> {{ r.name }}</label>
            }
            @if (!roles().length) { <span class="muted">No roles available yet.</span> }
          </fieldset>
          <div class="section family">
            <label class="chk">
              <input type="checkbox" name="fFamilyCircle" [(ngModel)]="fFamilyCircle" aria-describedby="g-family-hint" /> Family circle
            </label>
            <p id="g-family-hint" class="hint">Members can find each other in chat even when set to “Family only” visibility.</p>
          </div>
          @if (message() && !ok()) { <div class="banner" role="alert">{{ message() }}</div> }
          <div class="form-actions">
            <button class="btn-primary" [class.btn-spin]="busy()" type="submit" [disabled]="busy() || !fName.trim()">
              {{ busy() ? 'Saving…' : (editId() ? 'Save group' : 'Create group') }}
            </button>
            <button class="btn-secondary" type="button" (click)="cancel()">Cancel</button>
          </div>
        </form>
      </brand-modal>

      @if (loading()) {
        <app-loading-state mode="table" [count]="4" title="Loading groups…" />
      } @else if (loadError()) {
        <div class="card state" role="alert">
          <strong>Groups could not be loaded.</strong>
          <span class="muted">{{ loadError() }}</span>
          <button class="btn-secondary" type="button" (click)="reload()">Try again</button>
        </div>
      } @else {
        <brand-data-table [columns]="columns" [rows]="visibleGroups()" [trackBy]="trackById"
                           searchPlaceholder="Search groups…">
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
              <td>@if (g.isFamilyCircle) { <span class="status info">Family circle</span> } @else { <span class="faint">—</span> }</td>
              <td class="row-actions">
                <button class="btn-link" type="button" [attr.aria-expanded]="accessId() === g.id" [attr.aria-controls]="'group-access-' + g.id"
                        [attr.aria-label]="(accessId() === g.id ? 'Hide access for ' : 'View access for ') + g.name" (click)="toggleAccess(g)">{{ accessId() === g.id ? 'Hide access' : 'Access' }}</button>
                <button class="btn-link" type="button" [attr.aria-expanded]="membersId() === g.id" [attr.aria-controls]="'group-members-' + g.id"
                        [attr.aria-label]="'Members of ' + g.name" (click)="toggleMembers(g)">Members</button>
                <button class="btn-link" type="button" [attr.aria-label]="'Edit group ' + g.name" (click)="startEdit(g)">Edit</button>
                <button class="btn-link danger" type="button" [disabled]="busy()" [attr.aria-label]="'Delete group ' + g.name" (click)="remove(g)">Delete</button>
              </td>
            </tr>
            @if (accessId() === g.id) {
              <tr class="view-row" [id]="'group-access-' + g.id"><td colspan="5">
                <div class="view-panel" aria-live="polite">
                  @if (previewLoading()) {
                    <app-loading-state mode="inline" [compact]="true" title="Loading access…" />
                  } @else if (previewError()) {
                    <div class="row">
                      <span class="muted">Effective access could not be loaded.</span>
                      <button class="btn-secondary btn-sm" type="button" (click)="loadPreview(g)">Try again</button>
                    </div>
                  } @else if (preview(); as pv) {
                    <div class="grant-card">
                      <strong>Admin (this app)</strong>
                      <div class="grant-perms">
                        @for (p of pv.adminPermissions; track p) { <span class="badge">{{ permissionLabel(p) }}</span> }
                        @if (!pv.adminPermissions.length) { <span class="muted">No admin app access.</span> }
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
                    @if (!pv.siteAccess.length) { <span class="muted">No other website access.</span> }
                  }
                </div>
              </td></tr>
            }
            @if (membersId() === g.id) {
              <tr class="edit-row" [id]="'group-members-' + g.id"><td colspan="5">
                <div class="edit-panel">
                  <ul class="chips members" [attr.aria-label]="'Members of ' + g.name">
                    @for (uid of g.memberUserIds; track uid) {
                      <li class="member">
                        {{ userName(uid) }}
                        <button class="rm" type="button" [disabled]="busy()" [attr.aria-label]="'Remove ' + userName(uid) + ' from ' + g.name" (click)="removeMember(g, uid)">✕</button>
                      </li>
                    }
                    @if (!g.memberUserIds.length) { <li class="muted">No members yet.</li> }
                  </ul>
                  <div class="add-member">
                    <label class="sr-only" [attr.for]="'add-user-' + g.id">Add a user to {{ g.name }}</label>
                    <select class="input sm" [id]="'add-user-' + g.id" [(ngModel)]="addUserId" name="addUser">
                      <option value="">Add a user…</option>
                      @for (u of availableUsers(g); track u.id) {
                        <option [value]="u.id">{{ u.displayName }} ({{ u.email }})</option>
                      }
                    </select>
                    <button class="btn-secondary" [class.btn-spin]="busy()" type="button" [disabled]="!addUserId || busy()" (click)="addMember(g)">Add</button>
                  </div>
                </div>
              </td></tr>
            }
          </ng-template>
          <span table-empty>
            @if (groups().length) { No groups match these filters. } @else { No groups yet — create one with “New group”. }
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

  readonly columns: BrandTableColumn<GroupView>[] = [
    { key: 'name', label: 'Name', value: g => g.name, sortable: true },
    { key: 'roles', label: 'Roles', value: g => g.roleKeys.map(k => this.roleName(k)).join(', '), filterable: true },
    { key: 'members', label: 'Members', value: g => g.memberUserIds.length, sortable: true, align: 'right' },
    { key: 'family', label: 'Family', value: g => g.isFamilyCircle ? 'Family circle' : '', filterable: true },
    { key: 'actions', label: 'Actions', align: 'right' },
  ];

  trackById = (g: GroupView) => g.id;

  ngOnInit(): void {
    this.appFilter.set(this.route.snapshot.queryParamMap.get('app'));
    this.reload();
    this.api.listRoles().subscribe({ next: r => this.roles.set(r), error: () => {} });
    this.usersApi.list().subscribe({ next: u => this.users.set(u), error: () => {} });
    this.api.catalog().subscribe({
      next: c => { this.adminPermItems.set(c.adminPermissions); this.siteActionItems.set(c.siteActions); this.websites.set(c.websites); },
      error: () => {},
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
        if (!this.groups().length) this.loadError.set(this.reason(err, 'Check your connection and try again.'));
        else this.fail(err, 'Could not load groups.');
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
      next: () => { this.busy.set(false); this.cancel(); this.succeed(editing ? `Group “${req.name}” updated.` : `Group “${req.name}” created.`); this.reload(); },
      error: (err: HttpErrorResponse) => { this.busy.set(false); this.fail(err, 'Could not save group.'); },
    });
  }

  remove(g: GroupView): void {
    if (!confirm(`Delete the group “${g.name}”? Its ${g.memberUserIds.length} member(s) lose the access it grants.`)) return;
    this.busy.set(true);
    this.api.deleteGroup(g.id).subscribe({
      next: () => { this.busy.set(false); this.succeed(`Group “${g.name}” deleted.`); this.reload(); },
      error: (err: HttpErrorResponse) => { this.busy.set(false); this.fail(err, 'Could not delete group.'); },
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
      next: () => { this.busy.set(false); this.succeed(`${this.userName(this.addUserId)} added to ${g.name}.`); this.addUserId = ''; this.reload(); },
      error: (err: HttpErrorResponse) => { this.busy.set(false); this.fail(err, 'Could not add member.'); },
    });
  }

  removeMember(g: GroupView, userId: string): void {
    this.busy.set(true);
    this.api.removeMember(g.id, userId).subscribe({
      next: () => { this.busy.set(false); this.succeed(`${this.userName(userId)} removed from ${g.name}.`); this.reload(); },
      error: (err: HttpErrorResponse) => { this.busy.set(false); this.fail(err, 'Could not remove member.'); },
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
