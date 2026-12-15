import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink, ActivatedRoute } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { BrandDataTableComponent, BrandModalComponent, BrandTableColumn } from '@keshavsingh3197/web-ui';
import { RbacService } from '../../core/services/rbac.service';
import { I18nService } from '../../core/services/i18n.service';
import { scopedRoleKeys } from '../../core/services/rbac-scope.util';
import {
  CustomRoleView,
  PermissionCatalogItem,
  UpsertCustomRoleRequest,
  WebsiteAccessOption,
  WebsiteGrant,
} from '../../core/models/rbac.models';
import { LoadingStateComponent } from '../../shared/loading-state.component';
import { FocusReturn, focusById } from '../../shared/focus-return';

const ALL_WEBSITES_KEY = '*';
const ADMIN_WEBSITE_KEY = 'admin';

/**
 * Custom role management (Admin only). Every website — including this admin app itself — gets
 * its own configurable set of pages/actions: pick a site, choose what it grants, add it to the
 * role. The fixed Admin/Editor/Viewer roles remain the actual API authorization boundary; these
 * roles gate pages/UI and per-site access on top of that.
 */
@Component({
  selector: 'app-roles',
  imports: [FormsModule, RouterLink, BrandDataTableComponent, BrandModalComponent, LoadingStateComponent],
  template: `
    <div class="page">
      <header class="page-head">
        <div>
          <h1 class="page-title">{{ t('admin.roles.title') }}</h1>
          <p class="subtitle">{{ t('admin.roles.subtitle') }}</p>
        </div>
        <button class="btn-primary" type="button" (click)="startCreate()">+ {{ t('admin.roles.new') }}</button>
      </header>

      @if (appFilter(); as app) {
        <div class="scope-chip">
          <span>{{ t('admin.rbac.scopedTo') }} <strong>{{ app }}</strong></span>
          <a routerLink="/roles" [attr.aria-label]="t('admin.rbac.clearScope')">{{ t('common.actions.clear') }}</a>
        </div>
      }

      <div aria-live="polite" aria-atomic="true">
        @if (message()) {
          <div class="banner" [class.ok]="ok()">
            <span class="grow">{{ message() }}</span>
            <button class="btn-link dismiss" type="button" [attr.aria-label]="t('common.actions.dismissMessage')" (click)="message.set(null)">✕</button>
          </div>
        }
        @if (catalogError()) { <div class="banner warn">{{ t('admin.roles.catalogFailed') }}</div> }
      </div>

      <brand-modal [open]="showForm()" [heading]="editId() ? t('admin.roles.edit') : t('admin.roles.new')" (closed)="cancel()">
        <form (ngSubmit)="save()" novalidate>
          <div class="grid">
            <div class="field">
              <label class="field-label" for="r-key">{{ t('admin.roles.keySlug') }} <span class="req" aria-hidden="true">*</span></label>
              <input id="r-key" class="input mono" type="text" name="fKey" autocomplete="off" spellcheck="false" [(ngModel)]="fKey" [disabled]="!!editId()" required aria-describedby="r-key-hint" />
              <span id="r-key-hint" class="hint">{{ editId() ? t('admin.roles.keyLocked') : t('admin.roles.keyHint') }}</span>
            </div>
            <div class="field">
              <label class="field-label" for="r-name">{{ t('common.label.name') }} <span class="req" aria-hidden="true">*</span></label>
              <input id="r-name" class="input" type="text" name="fName" [(ngModel)]="fName" #fNameCtl="ngModel" required
                     [attr.aria-invalid]="fNameCtl.touched && !fName.trim()" aria-describedby="r-name-err" />
              @if (fNameCtl.touched && !fName.trim()) { <span id="r-name-err" class="field-error">{{ t('common.validation.nameRequired') }}</span> }
            </div>
            <div class="field wide">
              <label class="field-label" for="r-desc">{{ t('common.label.description') }} <span class="opt">({{ t('common.label.optional') }})</span></label>
              <input id="r-desc" class="input" type="text" name="fDesc" [(ngModel)]="fDesc" />
            </div>
          </div>

          <div class="configurator">
            <h3 class="section-label">{{ t('admin.roles.configureWebsite') }}</h3>
            <div class="field picker">
              <label class="field-label" for="r-site">{{ t('admin.roles.website') }}</label>
              <select id="r-site" class="input" name="siteKey" [(ngModel)]="pickedSite" (ngModelChange)="onPickSite($event)">
                <option value="">{{ t('admin.roles.selectWebsite') }}</option>
                @for (w of websiteOptions(); track w.key) {
                  <option [value]="w.key">{{ w.name }}{{ fGrants.has(w.key) ? ' (' + t('admin.roles.configured') + ')' : '' }}</option>
                }
              </select>
            </div>

            @if (pickedSite) {
              <div class="site-perms">
                @if (pickedSite === adminKey) {
                  <fieldset class="chips">
                    <legend>{{ t('admin.roles.pages') }}</legend>
                    @for (p of adminPages(); track p.key) {
                      <label class="chk" [title]="p.description">
                        <input type="checkbox" [checked]="pickedPermissions.has(p.key)" (change)="togglePermission(p.key)" /> {{ p.label }}
                      </label>
                    }
                  </fieldset>
                  <fieldset class="chips">
                    <legend>{{ t('common.label.actions') }}</legend>
                    @for (p of adminActions(); track p.key) {
                      <label class="chk" [title]="p.description">
                        <input type="checkbox" [checked]="pickedPermissions.has(p.key)" (change)="togglePermission(p.key)" /> {{ p.label }}
                      </label>
                    }
                  </fieldset>
                } @else {
                  <fieldset class="chips">
                    <legend>{{ t('admin.roles.permissionsOn', { site: siteName(pickedSite) }) }}</legend>
                    @for (p of siteActions(); track p.key) {
                      <label class="chk" [title]="p.description">
                        <input type="checkbox" [checked]="pickedPermissions.has(p.key)" (change)="togglePermission(p.key)" /> {{ p.label }}
                      </label>
                    }
                  </fieldset>
                }
                <div>
                  <button class="btn-secondary" type="button" [disabled]="!pickedPermissions.size" (click)="addGrant()">
                    {{ fGrants.has(pickedSite) ? t('admin.roles.updateSite') : t('admin.roles.addSite') }}
                  </button>
                </div>
              </div>
            }
          </div>

          <section class="section" aria-labelledby="r-configured">
            <h3 class="section-label" id="r-configured">{{ t('admin.roles.configuredWebsites', { n: fGrantList().length }) }}</h3>
            <div class="grant-list">
              @for (g of fGrantList(); track g.websiteKey) {
                <div class="grant-card">
                  <div class="grant-head">
                    <strong class="grow">{{ siteName(g.websiteKey) }}</strong>
                    <button class="btn-link" type="button" [attr.aria-label]="t('admin.roles.editPermsAria', { site: siteName(g.websiteKey) })" (click)="editGrant(g)">{{ t('common.actions.edit') }}</button>
                    <button class="btn-link danger" type="button" [attr.aria-label]="t('admin.roles.removeSiteAria', { site: siteName(g.websiteKey) })" (click)="removeGrant(g.websiteKey)">{{ t('common.actions.remove') }}</button>
                  </div>
                  <div class="grant-perms">
                    @for (p of g.permissions; track p) { <span class="badge">{{ permissionLabel(p) }}</span> }
                  </div>
                </div>
              }
              @if (!fGrantList().length) { <p class="muted-inline">{{ t('admin.roles.noneConfigured') }}</p> }
            </div>
          </section>

          @if (message() && !ok()) { <div class="banner" role="alert">{{ message() }}</div> }

          <div class="form-actions">
            <button class="btn-primary" [class.btn-spin]="busy()" type="submit" [disabled]="busy() || !fKey.trim() || !fName.trim()">
              {{ busy() ? t('common.state.saving') : (editId() ? t('admin.roles.save') : t('admin.roles.create')) }}
            </button>
            <button class="btn-secondary" type="button" (click)="cancel()">{{ t('common.actions.cancel') }}</button>
          </div>
        </form>
      </brand-modal>

      @if (loading()) {
        <app-loading-state mode="table" [count]="4" [title]="t('admin.roles.loading')" />
      } @else if (loadError()) {
        <div class="card state" role="alert">
          <strong>{{ t('admin.roles.loadFailed') }}</strong>
          <span class="muted">{{ loadError() }}</span>
          <button class="btn-secondary" type="button" (click)="reload()">{{ t('common.actions.retry') }}</button>
        </div>
      } @else {
        <brand-data-table [columns]="columns()" [rows]="visibleRoles()" [trackBy]="trackById"
                           [searchPlaceholder]="t('admin.roles.search')">
          <ng-template let-r>
            <tr [class.open]="viewId() === r.id">
              <td>
                <span class="name-cell"><strong>{{ r.name }}</strong> @if (r.isSystem) { <span class="badge neutral">{{ t('admin.roles.system') }}</span> }</span>
                @if (r.description) { <span class="desc">{{ r.description }}</span> }
              </td>
              <td><code>{{ r.key }}</code></td>
              <td class="num">{{ r.websiteGrants.length }}</td>
              <td class="when">{{ fmtDate(r.updatedAt) }}</td>
              <td class="row-actions">
                <button class="btn-link" type="button" [attr.aria-expanded]="viewId() === r.id" [attr.aria-controls]="'role-view-' + r.id"
                        [attr.aria-label]="t(viewId() === r.id ? 'admin.rbac.hideAccessAria' : 'admin.rbac.viewAccessAria', { name: r.name })" (click)="toggleView(r)">{{ viewId() === r.id ? t('common.actions.hide') : t('common.actions.view') }}</button>
                @if (!r.isSystem) {
                  <button class="btn-link" type="button" [attr.aria-label]="t('admin.roles.editAria', { name: r.name })" (click)="startEdit(r)">{{ t('common.actions.edit') }}</button>
                  <button class="btn-link danger" type="button" [disabled]="busy()" [attr.aria-label]="t('admin.roles.deleteAria', { name: r.name })" (click)="remove(r)">{{ t('common.actions.delete') }}</button>
                }
              </td>
            </tr>
            @if (viewId() === r.id) {
              <tr class="view-row" [id]="'role-view-' + r.id"><td colspan="5">
                <div class="view-panel">
                  @for (g of r.websiteGrants; track g.websiteKey) {
                    <div class="grant-card">
                      <strong>{{ siteName(g.websiteKey) }}</strong>
                      <div class="grant-perms">
                        @for (p of g.permissions; track p) { <span class="badge">{{ permissionLabel(p) }}</span> }
                      </div>
                    </div>
                  }
                  @if (!r.websiteGrants.length) { <span class="muted-inline">{{ t('admin.roles.noAccess') }}</span> }
                </div>
              </td></tr>
            }
          </ng-template>
          <span table-empty>
            @if (roles().length) { {{ t('admin.roles.emptyFiltered') }} } @else { {{ t('admin.roles.empty') }} }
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
    .banner + .banner { margin-top: var(--space-2); }
    .dismiss { color: inherit; padding: 0 var(--space-1); }
    .state { display: grid; justify-items: center; gap: var(--space-2); padding: var(--space-6) var(--space-4); text-align: center; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: var(--space-3); }
    .field.wide { grid-column: 1 / -1; }
    .req { color: var(--danger); }
    .opt { color: var(--faint); font-weight: 400; }
    .hint { display: block; margin-top: var(--space-1); }
    .field-error { display: block; margin-top: var(--space-1); color: var(--danger); font-size: var(--text-sm); }
    .mono { font-family: var(--font-mono); }
    .configurator { margin: var(--space-4) 0; padding: var(--space-3); border: 1px dashed var(--border-strong); border-radius: var(--radius-md); background: var(--surface-2); }
    .picker { max-width: 360px; }
    .site-perms { margin-top: var(--space-3); display: flex; flex-direction: column; gap: var(--space-3); }
    .section { margin: var(--space-4) 0; }
    .section-label { margin: 0 0 var(--space-2); color: var(--text-strong); font-size: var(--text-sm); font-weight: 650; }
    .chips { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); align-items: center; margin: 0; padding: 0; border: 0; min-width: 0; }
    .chips legend { width: 100%; padding: 0; margin-bottom: var(--space-1); color: var(--muted); font-size: var(--text-xs); font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; }
    .grant-list { display: flex; flex-direction: column; gap: var(--space-2); }
    .grant-card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-md); padding: var(--space-2) var(--space-3); }
    .grant-card > strong { display: block; margin-bottom: var(--space-1); font-size: var(--text-base); }
    .grant-head { display: flex; align-items: center; gap: var(--space-3); margin-bottom: var(--space-1); }
    .grant-perms { display: flex; flex-wrap: wrap; gap: var(--space-1); }
    .form-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-4); }
    td { padding: 0.6rem 0.75rem; border-bottom: 1px solid var(--border); color: var(--text); font-size: var(--text-base); vertical-align: middle; }
    .name-cell { display: inline-flex; align-items: center; gap: var(--space-2); }
    .desc { display: block; color: var(--muted); font-size: var(--text-sm); max-width: 40ch; }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .when { white-space: nowrap; color: var(--muted); font-variant-numeric: tabular-nums; }
    .row-actions { white-space: nowrap; text-align: right; }
    .row-actions .btn-link { padding: var(--space-1) var(--space-2); }
    tr.open td { background: var(--surface-2); }
    .view-row td { background: var(--surface-2); }
    .view-panel { display: flex; flex-direction: column; gap: var(--space-2); }
    .muted-inline { margin: 0; font-size: var(--text-sm); color: var(--muted); }
    @media (max-width: 560px) { .page-head > .btn-primary { width: 100%; } }
  `]
})
export class RolesComponent implements OnInit {
  private api = inject(RbacService);
  readonly i18n = inject(I18nService);
  private route = inject(ActivatedRoute);
  private readonly focus = new FocusReturn();
  readonly adminKey = ADMIN_WEBSITE_KEY;

  readonly roles = signal<CustomRoleView[]>([]);
  /** Set from the `?app=` query param when reached via a Websites-page drill-through link. */
  readonly appFilter = signal<string | null>(null);
  readonly visibleRoles = computed(() => {
    const app = this.appFilter();
    if (!app) return this.roles();
    const keys = scopedRoleKeys(this.roles(), app);
    return this.roles().filter(r => keys.has(r.key));
  });
  readonly adminPermItems = signal<PermissionCatalogItem[]>([]);
  readonly siteActionItems = signal<PermissionCatalogItem[]>([]);
  readonly websites = signal<WebsiteAccessOption[]>([]);
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly catalogError = signal(false);
  readonly busy = signal(false);
  readonly message = signal<string | null>(null);
  readonly ok = signal(false);
  readonly viewId = signal<string | null>(null);

  readonly showForm = signal(false);
  readonly editId = signal<string | null>(null);
  fKey = ''; fName = ''; fDesc = '';
  /** Working set of website grants being built up for the form, keyed by website key. */
  fGrants = new Map<string, WebsiteGrant>();

  pickedSite = '';
  readonly pickedPermissions = new Set<string>();

  /** A computed so the headers follow a language switch without a reload. */
  readonly columns = computed<BrandTableColumn<CustomRoleView>[]>(() => [
    { key: 'name', label: this.t('common.label.name'), value: r => r.name, sortable: true },
    { key: 'key', label: this.t('admin.roles.col.key'), value: r => r.key, sortable: true },
    { key: 'websites', label: this.t('admin.users.col.websites'), value: r => r.websiteGrants.length, sortable: true, align: 'right' },
    { key: 'updated', label: this.t('admin.roles.col.updated'), value: r => r.updatedAt, sortable: true },
    { key: 'actions', label: this.t('common.label.actions'), align: 'right' },
  ]);

  t(key: string, params?: Record<string, string | number>): string { return this.i18n.t(key, params); }

  fmtDate(value: string): string {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    return new Intl.DateTimeFormat(this.i18n.locale() === 'hi' ? 'hi-IN' : 'en-IN', { dateStyle: 'short', timeStyle: 'short' }).format(d);
  }

  trackById = (r: CustomRoleView) => r.id;

  adminPages(): PermissionCatalogItem[] { return this.adminPermItems().filter(p => p.category === 'Pages'); }
  adminActions(): PermissionCatalogItem[] { return this.adminPermItems().filter(p => p.category === 'Actions'); }
  siteActions(): PermissionCatalogItem[] { return this.siteActionItems(); }

  websiteOptions(): WebsiteAccessOption[] {
    return [{ key: ALL_WEBSITES_KEY, name: this.t('admin.rbac.allOtherWebsites') }, ...this.websites()];
  }

  private normalizeWebsiteKey(key: string): string {
    return key.trim().toLowerCase();
  }

  fGrantList(): WebsiteGrant[] {
    const ordered = [...this.fGrants.values()].map(g => ({
      websiteKey: this.normalizeWebsiteKey(g.websiteKey),
      permissions: [...new Set(g.permissions.map(p => p.trim()).filter(Boolean))].sort(),
    }));
    return [...new Map(ordered.map(g => [g.websiteKey, g])).values()].sort((a, b) => a.websiteKey.localeCompare(b.websiteKey));
  }

  ngOnInit(): void {
    this.appFilter.set(this.route.snapshot.queryParamMap.get('app'));
    this.reload();
    this.api.catalog().subscribe({
      next: c => {
        this.adminPermItems.set(c.adminPermissions);
        this.siteActionItems.set(c.siteActions);
        this.websites.set(c.websites.filter(w => w.key !== ADMIN_WEBSITE_KEY));
      },
      // Without the catalogue the table still works; names just fall back to raw keys.
      error: () => this.catalogError.set(true),
    });
  }

  reload(): void {
    // Only the first load blanks the table; a refresh after a save keeps the rows on screen.
    this.loading.set(this.roles().length === 0);
    this.loadError.set(null);
    this.api.listRoles().subscribe({
      next: r => { this.roles.set(r); this.loading.set(false); },
      error: (err: HttpErrorResponse) => {
        this.loading.set(false);
        if (!this.roles().length) this.loadError.set(this.reason(err, this.t('common.error.checkConnection')));
        else this.fail(err, this.t('admin.roles.loadFailedShort'));
      },
    });
  }

  siteName(key: string): string {
    if (key === ADMIN_WEBSITE_KEY) return this.t('admin.rbac.adminThisApp');
    if (key === ALL_WEBSITES_KEY) return this.t('admin.rbac.allOtherWebsites');
    return this.websites().find(w => w.key === key)?.name ?? key;
  }

  permissionLabel(key: string): string {
    return this.adminPermItems().find(p => p.key === key)?.label
      ?? this.siteActionItems().find(p => p.key === key)?.label
      ?? key;
  }

  onPickSite(key: string): void {
    this.pickedPermissions.clear();
    if (!key) return;
    const normalized = this.normalizeWebsiteKey(key);
    const existing = this.fGrants.get(normalized);
    existing?.permissions.forEach(p => this.pickedPermissions.add(p));
    if (normalized !== this.adminKey && this.pickedPermissions.size === 0) {
      this.pickedPermissions.add('site.view');
    }
    this.pickedSite = normalized;
  }

  togglePermission(key: string): void {
    if (this.pickedPermissions.has(key)) this.pickedPermissions.delete(key); else this.pickedPermissions.add(key);
  }

  addGrant(): void {
    if (!this.pickedSite) return;
    const key = this.normalizeWebsiteKey(this.pickedSite);
    const permissions = key === this.adminKey
      ? [...new Set([...this.pickedPermissions].map(p => p.trim()).filter(Boolean))].sort()
      : [...new Set([...this.pickedPermissions].map(p => p.trim()).filter(Boolean).length ? [...this.pickedPermissions] : ['site.view'])].sort();

    if (key !== this.adminKey && permissions.length === 0) return;
    this.fGrants.set(key, { websiteKey: key, permissions });
    this.pickedSite = '';
    this.pickedPermissions.clear();
  }

  editGrant(g: WebsiteGrant): void {
    this.pickedSite = this.normalizeWebsiteKey(g.websiteKey);
    this.pickedPermissions.clear();
    g.permissions.forEach(p => this.pickedPermissions.add(p));
    focusById('r-site');
  }

  removeGrant(websiteKey: string): void {
    const key = this.normalizeWebsiteKey(websiteKey);
    this.fGrants.delete(key);
    if (this.pickedSite === key) { this.pickedSite = ''; this.pickedPermissions.clear(); }
  }

  toggleView(r: CustomRoleView): void { this.viewId.set(this.viewId() === r.id ? null : r.id); }

  startCreate(): void {
    if (this.showForm() && !this.editId()) { this.showForm.set(false); return; }
    this.editId.set(null);
    this.fKey = ''; this.fName = ''; this.fDesc = '';
    this.fGrants = new Map();
    this.pickedSite = ''; this.pickedPermissions.clear();
    this.message.set(null);
    this.focus.capture();
    this.showForm.set(true);
    focusById('r-key');
  }

  startEdit(r: CustomRoleView): void {
    this.editId.set(r.id);
    this.fKey = r.key; this.fName = r.name; this.fDesc = r.description ?? '';
    this.fGrants = new Map(r.websiteGrants.map(g => [this.normalizeWebsiteKey(g.websiteKey), { websiteKey: this.normalizeWebsiteKey(g.websiteKey), permissions: [...new Set(g.permissions.map(p => p.trim()).filter(Boolean))].sort() }]));
    this.pickedSite = ''; this.pickedPermissions.clear();
    this.message.set(null);
    this.focus.capture();
    this.showForm.set(true);
    focusById('r-name');
  }

  cancel(): void {
    if (!this.showForm()) return;
    this.showForm.set(false); this.editId.set(null);
    this.focus.restore();
  }

  save(): void {
    if (!this.fKey.trim() || !this.fName.trim()) return;
    const req: UpsertCustomRoleRequest = {
      key: this.fKey.trim(),
      name: this.fName.trim(),
      description: this.fDesc.trim() || null,
      websiteGrants: this.fGrantList(),
    };
    this.busy.set(true);
    const editing = !!this.editId();
    const obs = editing ? this.api.updateRole(this.editId()!, req) : this.api.createRole(req);
    obs.subscribe({
      next: () => { this.busy.set(false); this.cancel(); this.succeed(this.t(editing ? 'admin.roles.updated' : 'admin.roles.created', { name: req.name })); this.reload(); },
      error: (err: HttpErrorResponse) => { this.busy.set(false); this.fail(err, this.t('admin.roles.saveFailed')); },
    });
  }

  remove(r: CustomRoleView): void {
    if (r.isSystem) return;
    if (!confirm(this.t('admin.roles.confirmDelete', { name: r.name }))) return;
    this.busy.set(true);
    this.api.deleteRole(r.id).subscribe({
      next: () => { this.busy.set(false); if (this.viewId() === r.id) this.viewId.set(null); this.succeed(this.t('admin.roles.deleted', { name: r.name })); this.reload(); },
      error: (err: HttpErrorResponse) => { this.busy.set(false); this.fail(err, this.t('admin.roles.deleteFailed')); },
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

