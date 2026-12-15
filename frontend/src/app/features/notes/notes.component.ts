import { ChangeDetectionStrategy, Component, ElementRef, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService, Note } from '../../core/services/api.service';
import { LoadingStateComponent } from '../../shared/loading-state.component';
import { I18nService } from '../../core/services/i18n.service';
import { LocaleFormat } from '../inbox/locale-format';

type Category = 'general' | 'family' | 'finance' | 'work';

const CATEGORIES: Category[] = ['general', 'family', 'finance', 'work'];

@Component({
  selector: 'app-notes',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule, LoadingStateComponent],
  template: `
    <div class="notes">
      <header class="notes-header">
        <div>
          <h1 class="page-title"><span aria-hidden="true">📝</span> {{ t('admin.nav.notes') }}</h1>
          <p class="subtitle">{{ t(notes().length === 1 ? 'admin.notes.countOne' : 'admin.notes.countMany', { count: fmt.number(notes().length) }) }}</p>
        </div>
        <button class="btn-primary" type="button" (click)="openForm($event)">+ {{ t('admin.notes.new') }}</button>
      </header>

      @if (notes().length > 0) {
        <div class="toolbar">
          <label class="sr-only" for="notes-search">{{ t('admin.notes.search') }}</label>
          <input id="notes-search" class="input search" type="search" [placeholder]="'🔍 ' + t('admin.notes.searchPlaceholder')"
                 [(ngModel)]="search" (ngModelChange)="page.set(1)" />
          <div class="chips" role="group" [attr.aria-label]="t('admin.notes.filterCategory')">
            <button class="chip" type="button" [class.active]="categoryFilter() === 'all'" [attr.aria-pressed]="categoryFilter() === 'all'"
                    (click)="selectCategory('all')">{{ t('admin.common.all') }} <span class="n">{{ notes().length }}</span></button>
            @for (c of categories; track c) {
              <button class="chip" type="button" [class.active]="categoryFilter() === c" [attr.aria-pressed]="categoryFilter() === c"
                      (click)="selectCategory(c)">{{ categoryLabel(c) }} <span class="n">{{ categoryCount(c) }}</span></button>
            }
          </div>
          <select class="input sort" [(ngModel)]="sortOrder" (ngModelChange)="page.set(1)" [attr.aria-label]="t('admin.notes.sort')">
            <option value="updated">{{ t('admin.notes.sort.updated') }}</option><option value="created">{{ t('admin.notes.sort.created') }}</option><option value="title">{{ t('admin.notes.sort.title') }}</option>
          </select>
        </div>
      }

      @if (errorMessage()) {
        <div class="banner" role="alert">
          <span class="grow">⚠️ {{ errorMessage() }}</span>
          <button class="btn-sm btn-secondary" type="button" (click)="loadNotes()">{{ t('common.actions.retry') }}</button>
        </div>
      }
      <p class="sr-only" aria-live="polite">{{ liveStatus() }}</p>

      @if (loading()) {
        <app-loading-state mode="cards" [count]="4" [title]="t('admin.notes.loading')" />
      } @else if (notes().length === 0 && !errorMessage()) {
        <div class="empty card">
          <span class="empty-icon" aria-hidden="true">🗒️</span>
          <strong>{{ t('admin.notes.empty') }}</strong>
          <p>{{ t('admin.notes.emptyHint') }}</p>
          <button class="btn-primary" type="button" (click)="openForm($event)">+ {{ t('admin.notes.new') }}</button>
        </div>
      } @else if (notes().length > 0 && filteredNotes().length === 0) {
        <div class="empty">
          <span>{{ t('admin.notes.noMatch') }}</span>
          <button class="btn-sm btn-secondary" type="button" (click)="clearFilters()">{{ t('admin.common.clearFilters') }}</button>
        </div>
      } @else if (notes().length > 0) {
        <p class="sr-only" aria-live="polite">{{ t('admin.notes.shown', { count: filteredNotes().length }) }}</p>
        <div class="notes-grid">
          @for (note of pagedNotes(); track note.id) {
            <article class="note-card" [attr.aria-labelledby]="'note-' + note.id">
              <div class="note-meta">
                <span class="badge" [ngClass]="tone(note.category)">{{ categoryLabel(note.category) }}</span>
                <small class="updated" [title]="t('admin.notes.updatedAt', { date: fmt.date(note.updatedAt, 'medium') })">{{ fmt.date(note.updatedAt, 'dateTime') }}</small>
              </div>
              <h2 class="note-title" [id]="'note-' + note.id">{{ note.title }}</h2>
              <p class="content" [class.expanded]="expandedId() === note.id" [id]="'note-body-' + note.id">{{ note.content }}</p>
              <div class="note-actions">
                <button class="text-btn" type="button" (click)="toggleExpanded(note.id!)"
                        [attr.aria-expanded]="expandedId() === note.id" [attr.aria-controls]="'note-body-' + note.id">
                  {{ t(expandedId() === note.id ? 'admin.notes.showLess' : 'admin.notes.read') }}
                </button>
                <button class="icon-btn" type="button" (click)="edit(note, $event)" [title]="t('common.actions.edit')"
                        [attr.aria-label]="t('admin.common.editItem', { name: note.title })">✏️</button>
                <button class="icon-btn danger" type="button" (click)="delete(note)" [title]="t('common.actions.delete')"
                        [disabled]="deletingId() === note.id" [attr.aria-label]="t('admin.common.deleteItem', { name: note.title })">🗑️</button>
              </div>
            </article>
          }
        </div>
        @if (pageCount() > 1) {
          <nav class="pagination" [attr.aria-label]="t('admin.notes.pages')">
            <button class="btn-secondary btn-sm" type="button" [disabled]="page() === 1" (click)="page.set(page() - 1)">← {{ t('admin.common.previous') }}</button>
            <span aria-live="polite">{{ t('admin.common.pageOf', { page: fmt.number(page()), total: fmt.number(pageCount()) }) }}</span>
            <button class="btn-secondary btn-sm" type="button" [disabled]="page() === pageCount()" (click)="page.set(page() + 1)">{{ t('admin.common.next') }} →</button>
          </nav>
        }
      }

      @if (showForm()) {
        <div class="scrim" (click)="cancelForm()">
          <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="note-dialog-title"
               (click)="$event.stopPropagation()" (keydown.escape)="cancelForm()">
            <h2 id="note-dialog-title">{{ t(editingNote ? 'admin.notes.edit' : 'admin.notes.new') }}</h2>
            <form (ngSubmit)="save()" novalidate>
              <div class="field-row">
                <div class="field grow">
                  <label class="field-label" for="note-title">{{ t('admin.common.title') }} <span class="req" aria-hidden="true">*</span></label>
                  <input #firstField id="note-title" name="title" class="input" required maxlength="200" [(ngModel)]="form.title"
                         [attr.aria-invalid]="submitted() && !form.title.trim()" [attr.aria-describedby]="submitted() && !form.title.trim() ? 'note-title-err' : null" />
                  @if (submitted() && !form.title.trim()) { <p id="note-title-err" class="field-err">{{ t('admin.notes.titleRequired') }}</p> }
                </div>
                <div class="field">
                  <label class="field-label" for="note-cat">{{ t('admin.common.category') }}</label>
                  <select id="note-cat" name="category" class="input cat-select" [(ngModel)]="form.category">
                    @for (c of categories; track c) { <option [value]="c">{{ categoryLabel(c) }}</option> }
                  </select>
                </div>
              </div>
              <div class="field">
                <label class="field-label" for="note-content">{{ t('admin.notes.content') }} <span class="req" aria-hidden="true">*</span></label>
                <textarea id="note-content" name="content" class="input" rows="8" required [(ngModel)]="form.content"
                          (keydown.control.enter)="save()" (keydown.meta.enter)="save()"
                          [attr.aria-invalid]="submitted() && !form.content.trim()" aria-describedby="note-content-hint"></textarea>
                <p id="note-content-hint" class="hint" [class.field-err]="submitted() && !form.content.trim()">
                  {{ submitted() && !form.content.trim() ? t('admin.notes.contentRequired') : t('admin.notes.charsHint', { count: fmt.number(form.content.length) }) }}
                </p>
              </div>
              @if (formError()) { <p class="banner" role="alert">{{ formError() }}</p> }
              <div class="form-actions">
                <button class="btn-secondary" type="button" [disabled]="saving()" (click)="cancelForm()">{{ t('common.actions.cancel') }}</button>
                <button class="btn-primary" type="submit" [class.btn-spin]="saving()" [disabled]="saving()">
                  {{ t(saving() ? 'admin.common.saving' : (editingNote ? 'admin.common.saveChanges' : 'admin.notes.create')) }}
                </button>
              </div>
            </form>
          </div>
        </div>
      }
    </div>
  `,
  styles: [`
    .notes { padding: var(--space-6); max-width: var(--content-max); margin: 0 auto; }
    .notes-header { display: flex; justify-content: space-between; align-items: flex-start; gap: var(--space-4); flex-wrap: wrap; margin-bottom: var(--space-5); }
    .subtitle { margin: var(--space-1) 0 0; }

    .toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); margin-bottom: var(--space-5); }
    .search { max-width: 280px; }
    .sort { max-width: 190px; margin-left: auto; }
    .chips { display: flex; flex-wrap: wrap; gap: .4rem; }
    .chip { border: 1px solid var(--border); background: var(--surface); color: var(--muted); padding: .3rem .85rem;
      font-size: var(--text-sm); cursor: pointer; text-transform: capitalize; min-height: 2rem; }
    .chip:hover { border-color: var(--brand); color: var(--brand); }
    .chip:focus-visible { outline: none; box-shadow: var(--focus-ring); }
    .chip.active { background: var(--brand); color: var(--brand-text); border-color: var(--brand); }
    .chip .n { opacity: .72; margin-left: .15rem; font-variant-numeric: tabular-nums; }

    textarea.input { resize: vertical; min-height: 8rem; }
    .field { margin-bottom: var(--space-4); }
    .field-row { display: flex; gap: var(--space-3); }
    .cat-select { text-transform: capitalize; min-width: 9rem; }
    .field-err { color: var(--danger); font-size: var(--text-sm); margin: var(--space-1) 0 0; }
    .hint { margin: var(--space-1) 0 0; }
    .req { color: var(--danger); }
    .input[aria-invalid='true'] { border-color: var(--danger); }
    .form-actions { display: flex; justify-content: flex-end; gap: var(--space-3); flex-wrap: wrap; }

    .notes-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: var(--space-4); }
    .note-card { display: flex; flex-direction: column; padding: var(--space-5);
      transition: transform var(--transition), box-shadow var(--transition), border-color var(--transition); }
    .note-card:hover, .note-card:focus-within { transform: translateY(-2px); box-shadow: var(--shadow-md); border-color: var(--border-strong); }
    .note-meta { display: flex; justify-content: space-between; align-items: center; gap: var(--space-2); margin-bottom: var(--space-2); }
    .note-meta .badge { text-transform: capitalize; }
    .updated { font-size: var(--text-xs); }
    .note-title { margin: 0 0 .4rem; font-size: var(--text-md); font-weight: 650; color: var(--text-strong); overflow-wrap: anywhere; }
    .content { margin: 0 0 var(--space-4); color: var(--muted); flex: 1; white-space: pre-wrap; overflow-wrap: anywhere;
      display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
    .content.expanded { display: block; overflow: visible; color: var(--text); }
    .note-actions { display: flex; justify-content: flex-end; align-items: center; gap: .4rem; }
    .text-btn { margin-right: auto; border: 0; background: transparent; color: var(--brand); cursor: pointer;
      font-size: var(--text-sm); font-weight: 600; padding: .25rem 0; }
    .text-btn:hover { text-decoration: underline; }
    .icon-btn.danger:hover:not(:disabled) { border-color: var(--danger-border); background: var(--danger-soft); }

    .pagination { display: flex; align-items: center; justify-content: center; gap: var(--space-3); margin-top: var(--space-5);
      color: var(--muted); font-size: var(--text-sm); }

    .empty.card { gap: var(--space-2); }
    .empty p { margin: 0; max-width: 30rem; }
    .empty strong { color: var(--text); }
    .empty-icon { font-size: 2.5rem; }
    .banner { margin-bottom: var(--space-4); }

    .scrim { position: fixed; inset: 0; background: var(--overlay); display: flex; align-items: center; justify-content: center; z-index: 1000; padding: var(--space-4); }
    .dialog { background: var(--surface); color: var(--text); border: 1px solid var(--border); border-radius: var(--radius-lg);
      padding: var(--space-5); width: 100%; max-width: 560px; max-height: calc(100vh - 2rem); overflow: auto; box-shadow: var(--shadow-lg); }
    .dialog h2 { margin: 0 0 var(--space-4); font-size: var(--text-xl); }

    @media (max-width: 640px) {
      .notes { padding: var(--space-4); }
      .notes-header .btn-primary { width: 100%; }
      .search, .sort { max-width: none; margin-left: 0; }
      .chips { flex-wrap: nowrap; overflow-x: auto; width: 100%; padding-bottom: 2px; }
      .field-row { flex-direction: column; gap: 0; }
      .form-actions button { flex: 1; }
    }
  `]
})
export class NotesComponent implements OnInit {
  readonly categories = CATEGORIES;
  private readonly i18n = inject(I18nService);
  /** Template shorthand; a method call (not a pure pipe) so a language switch re-renders in place. */
  protected readonly t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected readonly fmt = new LocaleFormat(this.i18n);

  categoryLabel(category: string): string {
    return (CATEGORIES as string[]).includes(category) ? this.t('admin.notes.category.' + category) : category;
  }

  notes = signal<Note[]>([]);
  loading = signal(false);
  saving = signal(false);
  showForm = signal(false);
  errorMessage = signal<string | null>(null);
  /** Save failures are shown inside the dialog — a page banner would sit hidden behind the scrim. */
  formError = signal<string | null>(null);
  submitted = signal(false);
  deletingId = signal<string | null>(null);
  liveStatus = signal('');
  editingNote: Note | null = null;

  private readonly firstField = viewChild<ElementRef<HTMLInputElement>>('firstField');
  private returnFocus: HTMLElement | null = null;

  search = signal('');
  categoryFilter = signal<Category | 'all'>('all');
  sortOrder = signal<'updated' | 'created' | 'title'>('updated');
  page = signal(1);
  expandedId = signal<string | null>(null);

  readonly filteredNotes = computed(() => {
    const term = this.search().trim().toLowerCase();
    const category = this.categoryFilter();
    return this.notes().filter((note) => {
      const matchesCategory = category === 'all' || note.category === category;
      const matchesSearch = !term
        || note.title.toLowerCase().includes(term)
        || note.content.toLowerCase().includes(term);
      return matchesCategory && matchesSearch;
    }).sort((a, b) => {
      if (this.sortOrder() === 'title') return a.title.localeCompare(b.title);
      const field = this.sortOrder() === 'created' ? 'createdAt' : 'updatedAt';
      return String(b[field] ?? '').localeCompare(String(a[field] ?? ''));
    });
  });
  readonly pageCount = computed(() => Math.max(1, Math.ceil(this.filteredNotes().length / 9)));
  readonly pagedNotes = computed(() => this.filteredNotes().slice((this.page() - 1) * 9, this.page() * 9));

  form: Note = { title: '', content: '', category: 'general' };

  constructor(private api: ApiService) {}

  ngOnInit() {
    this.loadNotes();
  }

  loadNotes() {
    this.loading.set(true);
    this.errorMessage.set(null);
    this.api.getNotes().subscribe({
      next: (data) => { this.notes.set(data); this.loading.set(false); },
      error: () => {
        this.errorMessage.set(this.t('admin.notes.err.load'));
        this.loading.set(false);
      }
    });
  }

  openForm(event?: Event) {
    this.editingNote = null;
    this.form = { title: '', content: '', category: 'general' };
    this.openDialog(event);
  }

  private openDialog(event?: Event) {
    this.returnFocus = (event?.currentTarget as HTMLElement | null) ?? (document.activeElement as HTMLElement | null);
    this.formError.set(null);
    this.submitted.set(false);
    this.showForm.set(true);
    setTimeout(() => this.firstField()?.nativeElement.focus());
  }

  /** Each category keeps one tone from the shared badge vocabulary, so the colour means the same everywhere. */
  tone(category: string): string {
    switch (category) {
      case 'family': return 'ok';
      case 'finance': return 'warn';
      case 'work': return 'info';
      default: return 'neutral';
    }
  }

  clearFilters() {
    this.search.set('');
    this.categoryFilter.set('all');
    this.page.set(1);
  }

  selectCategory(category: Category | 'all') { this.categoryFilter.set(category); this.page.set(1); }
  categoryCount(category: Category) { return this.notes().filter((note) => note.category === category).length; }
  toggleExpanded(id: string) { this.expandedId.update((current) => current === id ? null : id); }

  edit(note: Note, event?: Event) {
    this.editingNote = note;
    this.form = { ...note };
    this.openDialog(event);
  }

  cancelForm() {
    if (this.saving()) return;
    this.closeDialog();
  }

  private closeDialog() {
    this.showForm.set(false);
    this.editingNote = null;
    const target = this.returnFocus;
    this.returnFocus = null;
    setTimeout(() => target?.focus());
  }

  save() {
    if (this.saving()) return;
    this.submitted.set(true);
    this.form.title = this.form.title.trim();
    this.form.content = this.form.content.trim();
    if (!this.form.title || !this.form.content) {
      if (!this.form.title) this.firstField()?.nativeElement.focus();
      return;
    }
    this.formError.set(null);
    this.saving.set(true);
    if (this.editingNote?.id) {
      const id = this.editingNote.id;
      this.api.updateNote(id, this.form).subscribe({
        next: () => { this.notes.update((notes) => notes.map((note) => note.id === id ? { ...note, ...this.form, updatedAt: new Date().toISOString() } : note)); this.saving.set(false); this.liveStatus.set(this.t('admin.notes.saved')); this.closeDialog(); },
        error: () => { this.saving.set(false); this.formError.set(this.t('admin.notes.err.update')); }
      });
    } else {
      this.api.createNote(this.form).subscribe({
        next: (created) => { this.notes.update((notes) => [created, ...notes]); this.saving.set(false); this.liveStatus.set(this.t('admin.notes.created')); this.closeDialog(); },
        error: () => { this.saving.set(false); this.formError.set(this.t('admin.notes.err.create')); }
      });
    }
  }

  delete(note: Note) {
    const id = note.id;
    if (!id || !confirm(this.t('admin.notes.confirmDelete', { title: note.title }))) return;
    this.errorMessage.set(null);
    this.deletingId.set(id);
    this.api.deleteNote(id).subscribe({
      next: () => {
        this.deletingId.set(null);
        this.notes.update((notes) => notes.filter((n) => n.id !== id));
        if (this.page() > this.pageCount()) this.page.set(this.pageCount());
        this.liveStatus.set(this.t('admin.notes.deleted'));
      },
      error: () => { this.deletingId.set(null); this.errorMessage.set(this.t('admin.notes.err.delete')); }
    });
  }
}
