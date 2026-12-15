import { Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../../environments/environment';
import { I18nService } from '../../core/services/i18n.service';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

@Component({
  selector: 'app-data-deletion',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './data-deletion.component.html',
  styleUrls: ['./data-deletion.component.css']
})
export class DataDeletionComponent {
  private http = inject(HttpClient);
  readonly i18n = inject(I18nService);

  t(key: string, params?: Record<string, string | number>): string { return this.i18n.t(key, params); }

  email = '';
  reason = '';
  isSubmitting = false;
  successMessage: string | null = null;
  errorMessage: string | null = null;

  emailValid(): boolean {
    return EMAIL_PATTERN.test(this.email.trim());
  }

  onSubmit() {
    if (this.isSubmitting) return;
    if (!this.emailValid()) {
      this.errorMessage = this.t('common.validation.emailInvalid');
      return;
    }

    this.isSubmitting = true;
    this.errorMessage = null;
    this.successMessage = null;

    const apiUrl = `${environment.apiUrl}/family/data-deletion-request`;
    this.http.post<{ message: string }>(apiUrl, {
      email: this.email.trim(),
      // Stored with the request for the operator, so the default stays in one language.
      reason: this.reason.trim() || 'User requested account & tracking data deletion.'
    }).subscribe({
      next: () => {
        this.isSubmitting = false;
        // The server's confirmation is English-only, so the page shows its own wording in the active language.
        this.successMessage = this.t('admin.deletion.submitted');
        this.email = '';
        this.reason = '';
        // The form disappears on success; move focus to the confirmation so it isn't lost.
        setTimeout(() => document.getElementById('dd-success')?.focus());
      },
      error: (err) => {
        this.isSubmitting = false;
        this.errorMessage = err?.error?.error || this.t('admin.deletion.submitFailed');
      }
    });
  }
}
