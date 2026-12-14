import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { BrandDataTableComponent, BrandModalComponent, BrandTableColumn } from '@keshavsingh3197/web-ui';
import { AuthService } from '../../core/services/auth.service';
import { RbacService } from '../../core/services/rbac.service';
import { UsersService } from '../../core/services/users.service';
import { scopedRoleKeys } from '../../core/services/rbac-scope.util';
import { Role } from '../../core/models/auth.models';
import { CustomRoleView, GroupView } from '../../core/models/rbac.models';
import { CreateUserRequest, UpdateUserRequest, UserListItem } from '../../core/models/user.models';
import { LoadingStateComponent } from '../../shared/loading-state.component';
import { FocusReturn, focusById } from '../../shared/focus-return';

const MIN_PASSWORD = 12;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

@Component({
  selector: 'app-users',
  imports: [FormsModule, DatePipe, RouterLink, BrandDataTableComponent, BrandModalComponent, LoadingStateComponent],
  template: `
    <div class="page">
      <header class="page-head">
        <div>
          <h1 class="page-title">Users &amp; access</h1>
          <p class="subtitle">
            Accounts that can sign in to the family apps, their roles and which websites they reach.
            @if (!loading() && !loadError()) { <span class="count">{{ visibleUsers().length }} {{ visibleUsers().length === 1 ? 'user' : 'users' }}</span> }
          </p>
        </div>
        <button class="btn-primary" type="button" (click)="openCreate()">+ New user</button>
      </header>

      @if (appFilter(); as app) {
        <div class="scope-chip">
          <span>Scoped to website: <strong>{{ app }}</strong></span>
          <a routerLink="/users" aria-label="Clear website scope">Clear</a>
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

      @if (loading()) {
        <app-loading-state mode="table" [count]="5" title="Loading users…" />
      } @else if (loadError()) {
        <div class="card state" role="alert">
          <strong>Users could not be loaded.</strong>
          <span class="muted">{{ loadError() }}</span>
          <button class="btn-secondary" type="button" (click)="reload()">Try again</button>
        </div>
      } @else {
        <brand-data-table [columns]="columns" [rows]="visibleUsers()" [trackBy]="trackById" defaultSortKey="user" searchPlaceholder="Search users…">
          <ng-template let-u>
            <tr [class.inactive]="!u.isActive">
              <td>
                <span class="who">
                  <strong>{{ u.displayName }}</strong>
                  <span class="muted">{{ u.email }}</span>
                </span>
              </td>
              <td>
                <span class="badges">
                  @for (r of u.roles; track r) { <span class="badge" [class.neutral]="r !== 'Admin'">{{ r }}</span> }
                  @if (!u.roles.length) { <span class="faint">—</span> }
                </span>
              </td>
              <td class="sites">{{ websitesFor(u) }}</td>
              <td><span class="status" [class.ok]="u.isActive" [class.neutral]="!u.isActive">{{ u.isActive ? 'Active' : 'Disabled' }}</span></td>
              <td><span class="status" [class.ok]="u.twoFactorEnabled" [class.warn]="!u.twoFactorEnabled">{{ u.twoFactorEnabled ? 'Enabled' : 'Not enrolled' }}</span></td>
              <td class="when">{{ u.lastLoginAt ? (u.lastLoginAt | date:'short') : 'Never' }}</td>
              <td class="row-actions">
                <button class="btn-secondary btn-sm" type="button" [attr.aria-label]="'Edit ' + u.displayName + ' (' + u.email + ')'" (click)="edit(u)">Edit</button>
              </td>
            </tr>
          </ng-template>
          <span table-empty>
            @if (users().length) { No users match these filters. } @else { No users yet — create the first one with “New user”. }
          </span>
        </brand-data-table>
      }

      <brand-modal [open]="showCreate()" heading="New user" (closed)="closeCreate()">
        <form (ngSubmit)="create()" novalidate>
          <div class="grid">
            <div class="field">
              <label class="field-label" for="u-c-email">Email <span class="req" aria-hidden="true">*</span></label>
              <input id="u-c-email" class="input" type="email" name="cEmail" autocomplete="off" [(ngModel)]="cEmail" #cEmailCtl="ngModel" required
                     [attr.aria-invalid]="cEmailCtl.touched && !emailValid(cEmail)" aria-describedby="u-c-email-err" />
              @if (cEmailCtl.touched && !emailValid(cEmail)) { <span id="u-c-email-err" class="field-error">{{ cEmail ? 'Enter a valid email address.' : 'Email is required.' }}</span> }
            </div>
            <div class="field">
              <label class="field-label" for="u-c-name">Display name <span class="req" aria-hidden="true">*</span></label>
              <input id="u-c-name" class="input" name="cName" autocomplete="off" [(ngModel)]="cName" #cNameCtl="ngModel" required
                     [attr.aria-invalid]="cNameCtl.touched && !cName.trim()" aria-describedby="u-c-name-err" />
              @if (cNameCtl.touched && !cName.trim()) { <span id="u-c-name-err" class="field-error">Display name is required.</span> }
            </div>
            <div class="field">
              <label class="field-label" for="u-c-username">Username <span class="opt">(optional)</span></label>
              <input id="u-c-username" class="input" name="cUsername" autocomplete="off" [(ngModel)]="cUsername" />
            </div>
            <div class="field">
              <label class="field-label" for="u-c-phone">Phone <span class="opt">(optional)</span></label>
              <input id="u-c-phone" class="input" type="tel" name="cPhone" autocomplete="off" placeholder="+919876543210" [(ngModel)]="cPhone" aria-describedby="u-c-phone-hint" />
              <span id="u-c-phone-hint" class="hint">International format (E.164), e.g. +91…</span>
            </div>
            <div class="field wide">
              <label class="field-label" for="u-c-password">Temporary password <span class="req" aria-hidden="true">*</span></label>
              <input id="u-c-password" class="input" type="password" name="cPassword" autocomplete="new-password" [(ngModel)]="cPassword" #cPwCtl="ngModel" required
                     [attr.aria-invalid]="cPwCtl.touched && cPassword.length < minPassword" aria-describedby="u-c-password-hint" />
              <span id="u-c-password-hint" class="hint" [class.field-error]="cPwCtl.touched && cPassword.length < minPassword">
                At least {{ minPassword }} characters ({{ cPassword.length }}/{{ minPassword }}). The user must change it on first sign-in.
              </span>
            </div>
          </div>
          <fieldset class="choices">
            <legend>System roles</legend>
            @for (r of allRoles(); track r) { <label class="chk"><input type="checkbox" [checked]="cRoles.has(r)" (change)="toggleRole(cRoles, r)" /> {{ r }}</label> }
          </fieldset>
          <fieldset class="choices">
            <legend>Custom roles</legend>
            @for (r of customRoles(); track r.id) { <label class="chk"><input type="checkbox" [checked]="cCustomRoles.has(r.key)" (change)="toggleCustomRole(cCustomRoles, r.key)" /> {{ r.name }}</label> }
            @if (!customRoles().length) { <span class="muted">No custom roles have been created.</span> }
          </fieldset>
          @if (message()) { <div class="banner modal-msg" [class.ok]="ok()">{{ message() }}</div> }
          <div class="form-actions">
            <button class="btn-primary" [class.btn-spin]="busy()" type="submit" [disabled]="busy() || !createValid()">{{ busy() ? 'Creating…' : 'Create user' }}</button>
            <button class="btn-secondary" type="button" (click)="closeCreate()">Cancel</button>
          </div>
        </form>
      </brand-modal>

      <brand-modal [open]="!!editingUser()" [heading]="editingUser() ? 'Edit ' + editingUser()!.displayName : 'Edit user'" (closed)="closeEdit()">
        @if (editingUser(); as u) {
          <form (ngSubmit)="saveUser(u)" novalidate>
            <div class="grid">
              <div class="field">
                <label class="field-label" for="u-e-email">Email</label>
                <input id="u-e-email" class="input" [value]="u.email" disabled />
              </div>
              <div class="field">
                <label class="field-label" for="u-e-name">Display name <span class="req" aria-hidden="true">*</span></label>
                <input id="u-e-name" class="input" name="eName" [(ngModel)]="eName" required [attr.aria-invalid]="!eName.trim()" aria-describedby="u-e-name-err" />
                @if (!eName.trim()) { <span id="u-e-name-err" class="field-error">Display name is required.</span> }
              </div>
              <div class="field">
                <label class="field-label" for="u-e-username">Username</label>
                <input id="u-e-username" class="input" name="eUsername" [(ngModel)]="eUsername" />
              </div>
              <div class="field">
                <label class="field-label" for="u-e-phone">Phone</label>
                <input id="u-e-phone" class="input" type="tel" name="ePhone" [(ngModel)]="ePhone" />
              </div>
            </div>
            <fieldset class="choices">
              <legend>System roles</legend>
              @for (r of allRoles(); track r) { <label class="chk"><input type="checkbox" [checked]="eRoles.has(r)" (change)="toggleRole(eRoles, r)" /> {{ r }}</label> }
            </fieldset>
            <fieldset class="choices">
              <legend>Custom roles</legend>
              @for (r of customRoles(); track r.id) { <label class="chk"><input type="checkbox" [checked]="eCustomRoles.has(r.key)" (change)="toggleCustomRole(eCustomRoles, r.key)" /> {{ r.name }}</label> }
              @if (!customRoles().length) { <span class="muted">No custom roles have been created.</span> }
            </fieldset>
            <fieldset class="choices">
              <legend>Groups <span class="opt">(saved immediately)</span></legend>
              @for (g of groups(); track g.id) { <label class="chk"><input type="checkbox" [checked]="eGroups.has(g.id)" [disabled]="busy()" (change)="toggleGroup(u, g)" /> {{ g.name }}</label> }
              @if (!groups().length) { <span class="muted">No groups have been created.</span> }
            </fieldset>
            @if (message()) { <div class="banner modal-msg" [class.ok]="ok()">{{ message() }}</div> }
            <div class="form-actions">
              <button class="btn-primary" [class.btn-spin]="busy()" type="submit" [disabled]="busy() || !eName.trim()">{{ busy() ? 'Saving…' : 'Save changes' }}</button>
              <button class="btn-secondary" type="button" (click)="closeEdit()">Cancel</button>
            </div>
          </form>

          <section class="admin-actions" aria-labelledby="u-account-actions">
            <h3 id="u-account-actions">Account actions</h3>
            <div class="action-row">
              <div>
                <strong>{{ u.isActive ? 'Deactivate' : 'Activate' }} account</strong>
                <p class="hint">{{ u.isActive ? 'Blocks sign-in without deleting anything.' : 'Lets this user sign in again.' }}</p>
              </div>
              <button class="btn-secondary" type="button" [disabled]="busy()" (click)="toggleActive(u)">{{ u.isActive ? 'Deactivate user' : 'Activate user' }}</button>
            </div>
            <div class="action-row">
              <div class="grow">
                <label class="field-label" for="u-e-reset">Reset password</label>
                <input id="u-e-reset" class="input" type="password" autocomplete="new-password" [placeholder]="'New password (min ' + minPassword + ')'"
                       [(ngModel)]="resetPw" name="resetPassword" aria-describedby="u-e-reset-hint" />
                <p id="u-e-reset-hint" class="hint">The user must change it on next sign-in.</p>
              </div>
              <button class="btn-secondary" type="button" [disabled]="busy() || resetPw.length < minPassword" (click)="reset(u)">Reset password</button>
            </div>
            <div class="action-row danger-zone">
              <div>
                <strong>Delete user</strong>
                <p class="hint">{{ u.id === selfId() ? 'You cannot delete your own account.' : 'Permanently removes this account. This cannot be undone.' }}</p>
              </div>
              <button class="btn-danger" type="button" [disabled]="busy() || u.id === selfId()" (click)="remove(u)">Delete user</button>
            </div>
          </section>
        }
      </brand-modal>
    </div>`,
  styles: [`
    .page { display: grid; gap: var(--space-4); }
    .page-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: var(--space-3); }
    .subtitle { margin: var(--space-1) 0 0; max-width: 70ch; }
    .count { display: inline-block; margin-left: var(--space-2); padding: 0 var(--space-2); border-radius: var(--radius-pill); background: var(--surface-2); color: var(--muted); font-size: var(--text-xs); font-weight: 600; }
    .scope-chip { display: flex; align-items: center; gap: var(--space-2); padding: var(--space-2) var(--space-3); border: 1px solid var(--brand-border); border-radius: var(--radius-md); background: var(--brand-soft); color: var(--text); font-size: var(--text-sm); }
    .scope-chip a { margin-left: auto; font-weight: 600; }
    .modal-msg { margin-top: var(--space-4); }
    .dismiss { color: inherit; padding: 0 var(--space-1); }
    .state { display: grid; justify-items: center; gap: var(--space-2); padding: var(--space-6) var(--space-4); text-align: center; }
    td { padding: 0.6rem 0.75rem; border-bottom: 1px solid var(--border); vertical-align: middle; color: var(--text); font-size: var(--text-base); }
    .who { display: flex; flex-direction: column; min-width: 12rem; }
    .who .muted { font-size: var(--text-sm); }
    .badges { display: inline-flex; flex-wrap: wrap; gap: var(--space-1); }
    .sites { color: var(--muted); max-width: 16rem; }
    .when { white-space: nowrap; color: var(--muted); font-variant-numeric: tabular-nums; }
    .row-actions { text-align: right; white-space: nowrap; }
    .inactive td, .inactive .who strong { color: var(--muted); }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: var(--space-3); }
    .field.wide { grid-column: 1 / -1; }
    .req { color: var(--danger); }
    .opt { color: var(--faint); font-weight: 400; }
    .hint { margin: var(--space-1) 0 0; display: block; }
    .field-error { display: block; margin-top: var(--space-1); color: var(--danger); font-size: var(--text-sm); }
    .choices { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-4); margin: var(--space-4) 0 0; padding: 0; border: 0; min-width: 0; }
    .choices legend { width: 100%; padding: 0; margin-bottom: var(--space-2); color: var(--muted); font-size: var(--text-sm); font-weight: 600; }
    .form-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-5); }
    .admin-actions { display: grid; gap: var(--space-3); margin-top: var(--space-5); padding-top: var(--space-4); border-top: 1px solid var(--border); }
    .admin-actions h3 { font-size: var(--text-md); }
    .action-row { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: var(--space-3); padding: var(--space-3); border: 1px solid var(--border); border-radius: var(--radius-md); }
    .action-row p { margin: 0; }
    .danger-zone { border-color: var(--danger-border); background: color-mix(in srgb, var(--danger-soft) 55%, transparent); }
    @media (max-width: 560px) { .page-head > .btn-primary, .action-row > button { width: 100%; } }
  `]
})
export class UsersComponent implements OnInit {
  private api = inject(UsersService); private auth = inject(AuthService); private rbac = inject(RbacService); private route = inject(ActivatedRoute);
  private readonly focus = new FocusReturn();
  readonly minPassword = MIN_PASSWORD;
  readonly users = signal<UserListItem[]>([]); readonly allRoles = signal<Role[]>(['Admin', 'Editor', 'Viewer']); readonly roles = signal<CustomRoleView[]>([]); readonly groups = signal<GroupView[]>([]); readonly appFilter = signal<string | null>(null); readonly loading = signal(true); readonly loadError = signal<string | null>(null); readonly busy = signal(false); readonly message = signal<string | null>(null); readonly ok = signal(false); readonly showCreate = signal(false); readonly editingUser = signal<UserListItem | null>(null);
  /** Only user-defined roles belong in these pickers: Admin/Editor/Viewer are stored as system roles
   *  in the same collection, and listing them again here duplicates the "System roles" checkboxes. */
  readonly customRoles = computed(() => this.roles().filter(r => !r.isSystem));
  /** Every website any role grants access to — the source of the "Website" column and its filter. */
  readonly websiteNames = computed(() => new Map(this.roles().map(r => [r.key, r.websiteGrants.map(g => g.websiteKey)])));
  readonly visibleUsers = computed(() => { const app = this.appFilter(); if (!app) return this.users(); const keys = scopedRoleKeys(this.roles(), app); const groupIds = new Set(this.groups().filter(g => g.roleKeys.some(k => keys.has(k))).map(g => g.id)); return this.users().filter(u => u.roles.includes('Admin') || u.customRoleKeys.some(k => keys.has(k)) || u.groupIds.some(id => groupIds.has(id))); });
  /** Which websites a user can reach, via their own roles or any group they belong to. "*" (all
   *  websites) and the Admin system role both read as "All" — the same rule the API enforces. */
  websitesFor(u: UserListItem): string { if (u.roles.includes('Admin')) return 'All'; const byKey = this.websiteNames(); const roleKeys = new Set([...u.customRoleKeys, ...this.groups().filter(g => u.groupIds.includes(g.id)).flatMap(g => g.roleKeys)]); const sites = new Set([...roleKeys].flatMap(k => byKey.get(k) ?? [])); return sites.has('*') ? 'All' : [...sites].sort().join(', ') || '—'; }
  cEmail = ''; cName = ''; cUsername = ''; cPhone = ''; cPassword = ''; readonly cRoles = new Set<Role>(['Viewer']); readonly cCustomRoles = new Set<string>();
  eName = ''; eUsername = ''; ePhone = ''; resetPw = ''; readonly eRoles = new Set<Role>(); readonly eCustomRoles = new Set<string>(); readonly eGroups = new Set<string>();
  readonly columns: BrandTableColumn<UserListItem>[] = [
    { key: 'user', label: 'User', value: u => `${u.displayName} ${u.email}` },
    { key: 'roles', label: 'Roles', value: u => u.roles.join(', '), filterable: true },
    { key: 'websites', label: 'Websites', value: u => this.websitesFor(u), filterable: true },
    { key: 'status', label: 'Status', value: u => u.isActive ? 'Active' : 'Disabled', filterable: true },
    { key: 'twoFactor', label: '2FA', value: u => u.twoFactorEnabled ? 'Enabled' : 'Not enrolled', filterable: true },
    { key: 'lastLogin', label: 'Last login', value: u => u.lastLoginAt ?? '' },
    { key: 'actions', label: 'Actions', align: 'right' },
  ];
  trackById = (u: UserListItem) => u.id; selfId(): string | undefined { return this.auth.user()?.id; }
  emailValid(value: string): boolean { return EMAIL_PATTERN.test(value.trim()); }
  createValid(): boolean { return this.emailValid(this.cEmail) && !!this.cName.trim() && this.cPassword.length >= MIN_PASSWORD; }
  ngOnInit(): void {
    this.appFilter.set(this.route.snapshot.queryParamMap.get('app'));
    this.reload();
    this.api.roles().subscribe({
      next: r => {
        // Ensure MobileUser is always in the system roles list so it can be managed
        const completeRoles = new Set(r);
        completeRoles.add('MobileUser');
        this.allRoles.set(Array.from(completeRoles).sort());
      }
    });
    this.rbac.listRoles().subscribe({ next: r => this.roles.set(r) });
    this.rbac.listGroups().subscribe({ next: g => this.groups.set(g) });
  }
  reload(): void {
    // Only the first load blanks the table; a refresh after a save keeps the rows on screen.
    this.loading.set(this.users().length === 0);
    this.loadError.set(null);
    this.api.list().subscribe({
      next: list => {
        this.users.set(list);
        this.loading.set(false);
        // Keep an open edit dialog in step with the server (e.g. the Activate/Deactivate label).
        const open = this.editingUser();
        if (open) this.editingUser.set(list.find(x => x.id === open.id) ?? null);
      },
      error: (e: HttpErrorResponse) => {
        this.loading.set(false);
        if (!this.users().length) this.loadError.set(this.reason(e, 'Check your connection and try again.'));
        else this.fail(e, 'Could not refresh users.');
      },
    });
  }
  openCreate(): void { this.message.set(null); this.focus.capture(); this.showCreate.set(true); focusById('u-c-email'); }
  closeCreate(): void { this.showCreate.set(false); this.focus.restore(); }
  closeEdit(): void { this.editingUser.set(null); this.focus.restore(); }
  toggleRole(set: Set<Role>, role: Role): void { if (set.has(role)) set.delete(role); else set.add(role); }
  toggleCustomRole(set: Set<string>, key: string): void { if (set.has(key)) set.delete(key); else set.add(key); }
  create(): void {
    if (!this.createValid()) return;
    const req: CreateUserRequest = { email: this.cEmail.trim(), displayName: this.cName.trim(), username: this.cUsername.trim() || null, phoneNumber: this.cPhone.trim() || null, password: this.cPassword, roles: [...this.cRoles], customRoleKeys: [...this.cCustomRoles] };
    this.busy.set(true);
    this.api.create(req).subscribe({
      next: () => { this.busy.set(false); this.closeCreate(); this.cEmail = this.cName = this.cUsername = this.cPhone = this.cPassword = ''; this.cRoles.clear(); this.cRoles.add('Viewer'); this.cCustomRoles.clear(); this.succeed(`User ${req.email} created.`); this.reload(); },
      error: e => { this.busy.set(false); this.fail(e, 'Could not create user.'); },
    });
  }
  edit(u: UserListItem): void {
    this.eRoles.clear(); u.roles.forEach(r => this.eRoles.add(r));
    this.eCustomRoles.clear(); u.customRoleKeys.forEach(r => this.eCustomRoles.add(r));
    this.eGroups.clear(); u.groupIds.forEach(g => this.eGroups.add(g));
    this.eName = u.displayName; this.eUsername = u.username ?? ''; this.ePhone = u.phoneNumber ?? ''; this.resetPw = '';
    this.message.set(null);
    this.focus.capture();
    this.editingUser.set(u);
    focusById('u-e-name');
  }
  saveUser(u: UserListItem): void {
    if (!this.eName.trim()) return;
    const req: UpdateUserRequest = { displayName: this.eName.trim(), username: this.eUsername.trim() || null, phoneNumber: this.ePhone.trim() || null, roles: [...this.eRoles], customRoleKeys: [...this.eCustomRoles] };
    this.busy.set(true);
    this.api.update(u.id, req).subscribe({
      next: () => { this.busy.set(false); this.succeed('User details and roles updated.'); this.reload(); },
      error: e => { this.busy.set(false); this.fail(e, 'Could not save user changes.'); },
    });
  }
  toggleGroup(u: UserListItem, g: GroupView): void {
    this.busy.set(true);
    const was = this.eGroups.has(g.id);
    (was ? this.rbac.removeMember(g.id, u.id) : this.rbac.addMember(g.id, u.id)).subscribe({
      next: () => { this.busy.set(false); if (was) this.eGroups.delete(g.id); else this.eGroups.add(g.id); this.succeed(was ? `Removed from ${g.name}.` : `Added to ${g.name}.`); this.rbac.listGroups().subscribe({ next: gs => this.groups.set(gs) }); this.reload(); },
      error: e => { this.busy.set(false); this.fail(e, 'Could not update group membership.'); },
    });
  }
  toggleActive(u: UserListItem): void {
    this.busy.set(true);
    this.api.update(u.id, { isActive: !u.isActive }).subscribe({
      next: () => { this.busy.set(false); this.succeed(u.isActive ? 'User deactivated.' : 'User activated.'); this.reload(); },
      error: e => { this.busy.set(false); this.fail(e, 'Could not update user.'); },
    });
  }
  reset(u: UserListItem): void {
    if (this.resetPw.length < MIN_PASSWORD) return;
    this.busy.set(true);
    this.api.resetPassword(u.id, this.resetPw).subscribe({
      next: () => { this.busy.set(false); this.resetPw = ''; this.succeed('Password reset; user must change it on next sign-in.'); },
      error: e => { this.busy.set(false); this.fail(e, 'Could not reset password.'); },
    });
  }
  remove(u: UserListItem): void {
    if (u.id === this.selfId()) return;
    if (!confirm(`Delete ${u.displayName} (${u.email})? This cannot be undone.`)) return;
    this.busy.set(true);
    this.api.remove(u.id).subscribe({
      next: () => { this.busy.set(false); this.closeEdit(); this.succeed('User deleted.'); this.reload(); },
      error: e => { this.busy.set(false); this.fail(e, 'Could not delete user.'); },
    });
  }
  private succeed(msg: string): void { this.ok.set(true); this.message.set(msg); }
  private fail(err: HttpErrorResponse, fallback: string): void { this.ok.set(false); this.message.set(this.reason(err, fallback)); }
  private reason(err: HttpErrorResponse, fallback: string): string { return typeof err.error?.error === 'string' ? err.error.error : fallback; }
}
