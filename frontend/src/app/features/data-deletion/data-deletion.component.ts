import { Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../../environments/environment';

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
      this.errorMessage = 'Please enter a valid email address.';
      return;
    }

    this.isSubmitting = true;
    this.errorMessage = null;
    this.successMessage = null;

    const apiUrl = `${environment.apiUrl}/family/data-deletion-request`;
    this.http.post<{ message: string }>(apiUrl, {
      email: this.email.trim(),
      reason: this.reason.trim() || 'User requested account & tracking data deletion.'
    }).subscribe({
      next: (res) => {
        this.isSubmitting = false;
        this.successMessage = res.message || 'Your data deletion request has been submitted successfully.';
        this.email = '';
        this.reason = '';
        // The form disappears on success; move focus to the confirmation so it isn't lost.
        setTimeout(() => document.getElementById('dd-success')?.focus());
      },
      error: (err) => {
        this.isSubmitting = false;
        this.errorMessage = err?.error?.error || 'Failed to submit data deletion request. Please try again or contact privacy@keshavsingh.in.';
      }
    });
  }
}
