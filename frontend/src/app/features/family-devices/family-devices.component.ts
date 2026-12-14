import { Component, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { FamilyDeviceService } from '../../core/services/family-device.service';
import {
  FamDevice,
  FamDeviceCapabilities,
  FamLocation,
  FamAuditLog,
  FamQrSession,
  MobileUserAccount,
  FamContact,
  FamCallRecord,
  FamChatMessage,
  FamAppVersionConfig
} from '../../core/models/family-device.models';
import { UsersService } from '../../core/services/users.service';
import { UserListItem } from '../../core/models/user.models';
import { LoadingStateComponent } from '../../shared/loading-state.component';

type FamilyTab = 'fleet' | 'history' | 'logs' | 'qr' | 'accounts' | 'contacts' | 'comms' | 'version';

const DEFAULT_CAPABILITIES: FamDeviceCapabilities = {
  locationTrackingEnabled: true,
  callShieldEnabled: false,
  smsSyncEnabled: false,
  contactsSyncEnabled: true
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

@Component({
  selector: 'app-family-devices',
  imports: [FormsModule, DatePipe, DecimalPipe, LoadingStateComponent],
  templateUrl: './family-devices.component.html',
  styleUrl: './family-devices.component.css'
})
export class FamilyDevicesComponent implements OnInit {
  private readonly deviceService = inject(FamilyDeviceService);
  private readonly usersService = inject(UsersService);

  readonly adminUsers = signal<UserListItem[]>([]);

  readonly devices = signal<FamDevice[]>([]);
  readonly selectedDevice = signal<FamDevice | null>(null);
  readonly locationHistory = signal<FamLocation[]>([]);
  readonly historyLoading = signal(false);
  readonly historyFailed = signal(false);
  readonly auditLogs = signal<FamAuditLog[]>([]);
  readonly logsFailed = signal(false);
  readonly activeTab = signal<FamilyTab>('fleet');
  readonly loading = signal(false);
  readonly devicesFailed = signal(false);
  readonly error = signal<string | null>(null);
  readonly successMessage = signal<string | null>(null);
  private successTimer: ReturnType<typeof setTimeout> | null = null;

  // Settings Modal State — its own device slot, so closing the dialog doesn't clear the History tab's pick.
  readonly showSettingsModal = signal(false);
  readonly settingsDevice = signal<FamDevice | null>(null);
  readonly savingCapabilities = signal(false);
  readonly capabilitiesForm = signal<FamDeviceCapabilities>({ ...DEFAULT_CAPABILITIES });

  // Mobile account provisioning state (database-backed, zero hardcoded credentials)
  readonly mobileUsers = signal<MobileUserAccount[]>([]);
  readonly mobileUsersLoading = signal(false);
  readonly mobileUsersFailed = signal(false);
  readonly deletingUserId = signal<string | null>(null);
  newEmail = '';
  newUsername = '';
  newDisplayName = 'Google Play Reviewer';
  newPassword = '';
  readonly provisioningUser = signal(false);
  /** Set by a submit attempt; inline field errors stay hidden on an untouched form. */
  readonly provisionSubmitted = signal(false);

  // Contacts Management (Fam_Contacts)
  readonly contacts = signal<FamContact[]>([]);
  readonly contactsLoading = signal(false);
  readonly contactsFailed = signal(false);
  readonly contactsSearch = signal('');
  readonly filteredContacts = computed(() => {
    const q = this.contactsSearch().toLowerCase().trim();
    if (!q) return this.contacts();
    return this.contacts().filter(c =>
      (c.name && c.name.toLowerCase().includes(q)) ||
      (c.phoneNumber && c.phoneNumber.includes(q)) ||
      (c.email && c.email.toLowerCase().includes(q))
    );
  });

  // Calls & Chat Management (Fam_Calls, Fam_Messages)
  readonly calls = signal<FamCallRecord[]>([]);
  readonly messages = signal<FamChatMessage[]>([]);
  readonly commsLoading = signal(false);
  readonly callsFailed = signal(false);
  readonly messagesFailed = signal(false);

  // App Version & Update Management (Fam_AppConfig)
  readonly appVersionConfig = signal<FamAppVersionConfig | null>(null);
  readonly appVersionLoading = signal(false);
  readonly appVersionFailed = signal(false);
  readonly savingVersion = signal(false);
  readonly versionSubmitted = signal(false);
  versionLatest = '1.0.0';
  versionCode = 1;
  minSupportedVersionCode = 1;
  isUpdateMandatory = false;
  releaseNotes = 'Bug fixes and performance improvements.';
  playStoreUrl = 'market://details?id=in.keshavsingh.famsphere';

  // Lost mode modal state
  readonly lostModalOpen = signal(false);
  readonly lostBusy = signal(false);
  readonly targetDeviceForLost = signal<FamDevice | null>(null);
  lostMessageInput = 'This phone belongs to our family. Please call the owner immediately!';

  // QR modal / state
  readonly generatedQr = signal<FamQrSession | null>(null);
  readonly generatingQr = signal(false);
  qrPayloadType = 'DevicePairing';
  qrExpirationMinutes = 30;

  /** Where focus was before a dialog opened; restored when it closes. */
  private returnFocus: HTMLElement | null = null;

  readonly totalDevicesCount = computed(() => this.devices().length);
  readonly lostDevicesCount = computed(() => this.devices().filter(d => d.isLost).length);
  readonly onlineDevicesCount = computed(() => {
    const threshold = Date.now() - 15 * 60 * 1000; // 15 min
    return this.devices().filter(d => new Date(d.lastActiveAt).getTime() > threshold).length;
  });

  /** Tab strip model; the QR tab only exists once a pairing session has been generated. */
  readonly visibleTabs = computed(() => {
    const tabs: Array<{ id: FamilyTab; icon: string; label: string; count: number | null }> = [
      { id: 'fleet', icon: '📱', label: 'Device Fleet', count: this.totalDevicesCount() },
      { id: 'history', icon: '🗺️', label: 'Location Breadcrumbs', count: null },
      { id: 'logs', icon: '🛡️', label: 'Security Audit Logs', count: this.auditLogs().length },
      { id: 'accounts', icon: '👥', label: 'Mobile App Accounts', count: this.mobileUsers().length },
      { id: 'contacts', icon: '📇', label: 'Family Contacts', count: this.contacts().length },
      { id: 'comms', icon: '📞', label: 'Calls & Chat', count: this.calls().length },
      { id: 'version', icon: '🚀', label: 'App Updates & Release', count: null },
    ];
    if (this.generatedQr()) tabs.push({ id: 'qr', icon: '📷', label: 'QR Pairing Session', count: null });
    return tabs;
  });

  ngOnInit(): void {
    this.refreshAll();
    this.usersService.list().subscribe({
      // Filter out users who already have the MobileUser role.
      next: users => this.adminUsers.set(users.filter(u => !u.roles.includes('MobileUser'))),
      // No logging here: the payload is a list of people.
      error: () => this.error.set('Failed to load admin users for mapping.')
    });
  }

  /** Esc closes whichever dialog is open. */
  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.lostModalOpen()) this.closeLostModal();
    if (this.showSettingsModal()) this.closeSettingsModal();
  }

  /** WAI-ARIA tabs pattern: arrows/Home/End move between tabs and move focus with the selection. */
  onTabKey(event: KeyboardEvent): void {
    const ids = this.visibleTabs().map(t => t.id);
    const i = ids.indexOf(this.activeTab());
    let next = -1;
    if (event.key === 'ArrowRight') next = (i + 1) % ids.length;
    else if (event.key === 'ArrowLeft') next = (i - 1 + ids.length) % ids.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = ids.length - 1;
    if (next < 0) return;
    event.preventDefault();
    this.setTab(ids[next]);
    document.getElementById('fd-tab-' + ids[next])?.focus();
  }

  refreshAll(): void {
    this.loading.set(true);
    this.devicesFailed.set(false);
    this.error.set(null);

    this.deviceService.getDevices().subscribe({
      next: devs => {
        this.devices.set(devs);
        this.loading.set(false);
        const current = this.selectedDevice();
        if (current) {
          // Keep the history pick but swap in the fresh copy (battery, location, lost state).
          const fresh = devs.find(d => d.deviceId === current.deviceId);
          if (fresh) this.selectedDevice.set(fresh);
        } else if (devs.length > 0) {
          this.selectDevice(devs[0]);
        }
      },
      error: err => {
        this.devicesFailed.set(true);
        this.error.set('Failed to load family devices. ' + (err.error?.message || err.message));
        this.loading.set(false);
      }
    });

    this.loadAuditLogs();
    this.loadMobileUsers();
  }

  loadAuditLogs(): void {
    this.logsFailed.set(false);
    this.deviceService.getAuditLogs(100).subscribe({
      next: logs => this.auditLogs.set(logs),
      error: () => this.logsFailed.set(true)
    });
  }

  selectDevice(dev: FamDevice): void {
    this.selectedDevice.set(dev);
    this.loadHistory(dev.deviceId);
  }

  /** The history `<select>` emits a device id, not a device. */
  selectDeviceById(deviceId: string): void {
    const dev = this.devices().find(d => d.deviceId === deviceId);
    if (dev) this.selectDevice(dev);
  }

  showHistory(dev: FamDevice): void {
    this.selectDevice(dev);
    this.setTab('history');
  }

  loadHistory(deviceId: string): void {
    this.historyLoading.set(true);
    this.historyFailed.set(false);
    this.deviceService.getDeviceHistory(deviceId, 48).subscribe({
      next: history => {
        // Ignore a late answer for a device the user has already switched away from.
        if (this.selectedDevice()?.deviceId !== deviceId) return;
        this.locationHistory.set(history);
        this.historyLoading.set(false);
      },
      error: () => {
        if (this.selectedDevice()?.deviceId !== deviceId) return;
        this.locationHistory.set([]);
        this.historyLoading.set(false);
        this.historyFailed.set(true);
      }
    });
  }

  openSettingsModal(dev: FamDevice): void {
    this.settingsDevice.set(dev);
    this.capabilitiesForm.set({ ...DEFAULT_CAPABILITIES, ...(dev.capabilities ?? {}) });
    this.showSettingsModal.set(true);
    this.openDialog();
  }

  closeSettingsModal(): void {
    this.showSettingsModal.set(false);
    this.settingsDevice.set(null);
    this.restoreFocus();
  }

  toggleCapability(key: keyof FamDeviceCapabilities, event: Event): void {
    const isChecked = (event.target as HTMLInputElement).checked;
    this.capabilitiesForm.set({ ...this.capabilitiesForm(), [key]: isChecked });
  }

  saveCapabilities(): void {
    const dev = this.settingsDevice();
    if (!dev) return;
    this.savingCapabilities.set(true);
    this.deviceService.updateCapabilities(dev.deviceId, this.capabilitiesForm()).subscribe({
      next: (updatedDev: FamDevice) => {
        this.devices.set(this.devices().map(d => d.id === updatedDev.id ? updatedDev : d));
        if (this.selectedDevice()?.id === updatedDev.id) this.selectedDevice.set(updatedDev);
        this.flash('Capabilities saved successfully.');
        this.savingCapabilities.set(false);
        this.closeSettingsModal();
      },
      error: () => {
        this.error.set('Failed to save settings.');
        this.savingCapabilities.set(false);
      }
    });
  }

  openLostModal(dev: FamDevice): void {
    this.targetDeviceForLost.set(dev);
    this.lostMessageInput = dev.lostMessage || 'This phone is reported LOST. Please call our family.';
    this.lostModalOpen.set(true);
    this.openDialog();
  }

  closeLostModal(): void {
    this.lostModalOpen.set(false);
    this.targetDeviceForLost.set(null);
    this.restoreFocus();
  }

  confirmLostMode(isLost: boolean): void {
    const dev = this.targetDeviceForLost();
    if (!dev || this.lostBusy()) return;

    this.lostBusy.set(true);
    this.deviceService.setLostMode(dev.deviceId, {
      isLost,
      lostMessage: isLost ? this.lostMessageInput : undefined
    }).subscribe({
      next: updated => {
        this.lostBusy.set(false);
        this.devices.update(list => list.map(d => d.deviceId === updated.deviceId ? updated : d));
        if (this.selectedDevice()?.deviceId === updated.deviceId) {
          this.selectedDevice.set(updated);
        }
        this.closeLostModal();
        this.flash(isLost ? `Lost Mode activated for ${updated.deviceName}` : `Device ${updated.deviceName} marked found.`);
      },
      error: err => {
        this.lostBusy.set(false);
        this.error.set('Failed to update Lost Mode: ' + (err.error?.message || err.message));
      }
    });
  }

  generateQr(): void {
    if (this.generatingQr()) return;
    this.generatingQr.set(true);
    this.deviceService.createQrSession({
      payloadType: this.qrPayloadType,
      payloadData: JSON.stringify({
        familyScope: 'FamilyCircle',
        timestamp: new Date().toISOString()
      }),
      expirationMinutes: this.qrExpirationMinutes
    }).subscribe({
      next: session => {
        this.generatingQr.set(false);
        this.generatedQr.set(session);
        this.activeTab.set('qr');
      },
      error: err => {
        this.generatingQr.set(false);
        this.error.set('Failed to create QR code: ' + (err.error?.message || err.message));
      }
    });
  }

  getGoogleMapsUrl(lat: number, lng: number): string {
    return `https://www.google.com/maps?q=${lat},${lng}`;
  }

  getOpenStreetMapUrl(lat: number, lng: number): string {
    return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=16/${lat}/${lng}`;
  }

  isRecentlyActive(lastActiveAt: string): boolean {
    const diffMs = Date.now() - new Date(lastActiveAt).getTime();
    return diffMs < 15 * 60 * 1000;
  }

  /** 75 → "1:15", 3725 → "1:02:05". */
  formatDuration(totalSeconds: number): string {
    const s = Math.max(0, Math.round(Number(totalSeconds) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
  }

  loadMobileUsers(): void {
    this.mobileUsersLoading.set(true);
    this.mobileUsersFailed.set(false);
    this.deviceService.getMobileUsers().subscribe({
      next: users => {
        this.mobileUsers.set(users);
        this.mobileUsersLoading.set(false);
      },
      error: () => {
        this.mobileUsersLoading.set(false);
        this.mobileUsersFailed.set(true);
      }
    });
  }

  onSelectAdminUser(event: Event): void {
    const userId = (event.target as HTMLSelectElement).value;
    if (!userId) return;
    const user = this.adminUsers().find(u => u.id === userId);
    if (user) {
      this.newEmail = user.email || '';
      this.newUsername = user.username || '';
      this.newDisplayName = user.displayName || 'Mobile User';
    }
  }

  emailError(): string {
    if (!this.provisionSubmitted()) return '';
    const v = this.newEmail.trim();
    if (!v) return 'Email is required.';
    return EMAIL_PATTERN.test(v) ? '' : 'Enter a valid email address.';
  }

  passwordError(): string {
    if (!this.provisionSubmitted()) return '';
    if (!this.newPassword) return 'Password is required.';
    return this.newPassword.length < 8 ? 'Use at least 8 characters.' : '';
  }

  provisionUser(): void {
    this.provisionSubmitted.set(true);
    if (this.emailError() || this.passwordError()) return;
    this.provisioningUser.set(true);
    this.error.set(null);
    this.deviceService.provisionMobileUser({
      email: this.newEmail.trim(),
      username: this.newUsername.trim() || undefined,
      displayName: this.newDisplayName.trim() || 'Mobile User',
      password: this.newPassword
    }).subscribe({
      next: user => {
        this.mobileUsers.update(list => [user, ...list]);
        this.provisioningUser.set(false);
        this.provisionSubmitted.set(false);
        this.flash(`Mobile user ${user.email} provisioned in database with mobile-only privileges.`, 5000);
        this.newEmail = '';
        this.newUsername = '';
        this.newPassword = '';
      },
      error: err => {
        this.error.set('Failed to provision mobile user: ' + (err.error?.error || err.message));
        this.provisioningUser.set(false);
      }
    });
  }

  deleteUser(user: MobileUserAccount): void {
    if (!confirm(`Are you sure you want to delete mobile account "${user.email}"? This will revoke mobile app access immediately.`)) {
      return;
    }
    this.deletingUserId.set(user.id);
    this.deviceService.deleteMobileUser(user.id).subscribe({
      next: () => {
        this.deletingUserId.set(null);
        this.mobileUsers.update(list => list.filter(u => u.id !== user.id));
        this.flash(`Account ${user.email} deleted and sessions revoked.`);
      },
      error: err => {
        this.deletingUserId.set(null);
        this.error.set('Failed to delete mobile user: ' + (err.error?.error || err.message));
      }
    });
  }

  setTab(tab: FamilyTab): void {
    this.activeTab.set(tab);
    if (tab === 'contacts' && this.contacts().length === 0) {
      this.loadContacts();
    } else if (tab === 'comms' && this.calls().length === 0 && this.messages().length === 0) {
      this.loadComms();
    } else if (tab === 'version') {
      this.loadAppVersionConfig();
    }
  }

  loadContacts(): void {
    this.contactsLoading.set(true);
    this.contactsFailed.set(false);
    this.deviceService.getContacts().subscribe({
      next: list => {
        this.contacts.set(list);
        this.contactsLoading.set(false);
      },
      error: () => {
        this.contactsLoading.set(false);
        this.contactsFailed.set(true);
      }
    });
  }

  /** Calls and messages load in parallel; the shared spinner stops only once both have answered. */
  loadComms(): void {
    this.commsLoading.set(true);
    this.callsFailed.set(false);
    this.messagesFailed.set(false);
    let pending = 2;
    const done = () => { if (--pending === 0) this.commsLoading.set(false); };
    this.deviceService.getCalls(50).subscribe({
      next: list => { this.calls.set(list); done(); },
      error: () => { this.callsFailed.set(true); done(); }
    });
    this.deviceService.getChatMessages(50).subscribe({
      next: list => { this.messages.set(list); done(); },
      error: () => { this.messagesFailed.set(true); done(); }
    });
  }

  loadAppVersionConfig(): void {
    this.appVersionLoading.set(true);
    this.appVersionFailed.set(false);
    this.versionSubmitted.set(false);
    this.deviceService.getAppVersionConfig().subscribe({
      next: cfg => {
        this.appVersionConfig.set(cfg);
        this.versionLatest = cfg.latestVersion;
        this.versionCode = cfg.latestVersionCode;
        this.minSupportedVersionCode = cfg.minSupportedVersionCode;
        this.isUpdateMandatory = cfg.isUpdateMandatory;
        this.releaseNotes = cfg.releaseNotes;
        this.playStoreUrl = cfg.playStoreUrl;
        this.appVersionLoading.set(false);
      },
      error: () => {
        this.appVersionLoading.set(false);
        this.appVersionFailed.set(true);
      }
    });
  }

  /** Inline validation for the version form, shown after the first publish attempt. */
  versionErrors(): { latest: string; code: string; min: string; url: string } {
    const none = { latest: '', code: '', min: '', url: '' };
    if (!this.versionSubmitted()) return none;
    const code = Number(this.versionCode);
    const min = Number(this.minSupportedVersionCode);
    const codeOk = Number.isInteger(code) && code >= 1;
    return {
      latest: String(this.versionLatest ?? '').trim() ? '' : 'Version name is required.',
      code: codeOk ? '' : 'Enter a whole number of 1 or more.',
      min: !Number.isInteger(min) || min < 1
        ? 'Enter a whole number of 1 or more.'
        : (codeOk && min > code ? 'Cannot be higher than the latest version code.' : ''),
      url: String(this.playStoreUrl ?? '').trim() ? '' : 'Store URI is required.',
    };
  }

  saveAppVersionConfig(): void {
    this.versionSubmitted.set(true);
    if (Object.values(this.versionErrors()).some(Boolean)) return;
    this.savingVersion.set(true);
    this.error.set(null);
    this.deviceService.updateAppVersionConfig({
      latestVersion: this.versionLatest.trim(),
      latestVersionCode: Number(this.versionCode),
      minSupportedVersionCode: Number(this.minSupportedVersionCode),
      isUpdateMandatory: this.isUpdateMandatory,
      releaseNotes: this.releaseNotes,
      playStoreUrl: this.playStoreUrl.trim()
    }).subscribe({
      next: cfg => {
        this.appVersionConfig.set(cfg);
        this.savingVersion.set(false);
        this.flash('App update policy and Google Play version published successfully.');
      },
      error: err => {
        let errMsg = err.error?.message || err.message;
        if (err.error?.errors) {
          const validationErrors = Object.values(err.error.errors).flat().join(' ');
          if (validationErrors) {
            errMsg = validationErrors;
          }
        }
        this.error.set('Failed to save version config: ' + errMsg);
        this.savingVersion.set(false);
      }
    });
  }

  /** Keeps Tab / Shift+Tab inside the open dialog (aria-modal promises the rest of the page is inert). */
  trapFocus(event: KeyboardEvent): void {
    if (event.key !== 'Tab') return;
    const panel = event.currentTarget as HTMLElement;
    const items = Array.from(panel.querySelectorAll<HTMLElement>(
      'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])'
    ));
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }

  /** Remembers the opener and moves focus into the dialog once it has rendered. */
  private openDialog(): void {
    this.returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setTimeout(() => (document.querySelector('.modal-card [data-autofocus]') as HTMLElement | null)?.focus());
  }

  private restoreFocus(): void {
    const el = this.returnFocus;
    this.returnFocus = null;
    if (el?.isConnected) setTimeout(() => el.focus());
  }

  /** Shows a success note that clears itself; a newer note restarts the timer. */
  private flash(message: string, ms = 4000): void {
    this.successMessage.set(message);
    if (this.successTimer) clearTimeout(this.successTimer);
    this.successTimer = setTimeout(() => this.successMessage.set(null), ms);
  }
}
