import {
  ChangeDetectionStrategy, Component, ElementRef, HostListener, OnInit, computed, inject, signal, viewChild,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse, HttpEventType } from '@angular/common/http';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { FilesService } from '../../core/services/files.service';
import { UsersService } from '../../core/services/users.service';
import { RbacService } from '../../core/services/rbac.service';
import {
  AccessLevel, BreadcrumbItem, BrowseView, FolderDto, FolderShareDto, ShareLevel, SubjectType, UserFile,
} from '../../core/models/file.models';
import { UserListItem } from '../../core/models/user.models';
import { GroupView } from '../../core/models/rbac.models';
import { LoadingStateComponent } from '../../shared/loading-state.component';

interface UploadItem { ref: number; name: string; progress: number; error?: string; }
interface FileKind { label: string; cls: string; }
type PreviewKind = 'image' | 'pdf' | 'text';

@Component({
  selector: 'app-files',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule, LoadingStateComponent],
  template: `
    <div class="docs">
      <header class="head">
        <div class="title-block">
          <h1 class="page-title">Documents</h1>
          <nav class="crumbs" aria-label="Folder path">
            <ol>
              <li><button type="button" class="crumb" (click)="open(null)"
                          [attr.aria-current]="!breadcrumb().length ? 'location' : null">🏠 Home</button></li>
              @for (c of breadcrumb(); track c.id; let last = $last) {
                <li><span class="sep" aria-hidden="true">›</span>
                  <button type="button" class="crumb" (click)="open(c.id)" [attr.aria-current]="last ? 'location' : null">{{ c.name }}</button></li>
              }
            </ol>
          </nav>
        </div>
        <div class="tools">
          @if (canEdit()) {
            <button type="button" class="btn secondary" (click)="toggleNewFolder()" [attr.aria-expanded]="newFolderOpen()">
              <svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8l-2-2Zm2 6a1 1 0 0 1 1 1v2h2a1 1 0 1 1 0 2h-2v2a1 1 0 1 1-2 0v-2H9a1 1 0 1 1 0-2h2v-2a1 1 0 0 1 1-1Z"/></svg>
              New folder
            </button>
            <button type="button" class="btn primary" (click)="pickFiles()">
              <svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a1 1 0 0 1 1 1v9.6l3.3-3.3a1 1 0 1 1 1.4 1.4l-5 5a1 1 0 0 1-1.4 0l-5-5a1 1 0 1 1 1.4-1.4l3.3 3.3V4a1 1 0 0 1 1-1Zm-7 15a1 1 0 0 1 1-1h12a1 1 0 1 1 0 2H6a1 1 0 0 1-1-1Z"/></svg>
              Upload
            </button>
          }
          @if (folderId() && canManage()) {
            <button type="button" class="btn secondary" (click)="openShare(currentAsFolder(), $event)">
              <svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8a3 3 0 1 0-2.8-4H15a3 3 0 0 0 .1 2l-6 3.5a3 3 0 1 0 0 5L15 18a3 3 0 1 0 .8-1.7L9.9 13a3 3 0 0 0 0-2l6-3.5c.5.9 1.4 1.5 2.4 1.5Z"/></svg>
              Share this folder
            </button>
          }
        </div>
      </header>
      <input #picker type="file" hidden multiple (change)="onPick($event)" aria-label="Choose files to upload">

      @if (newFolderOpen()) {
        <form class="newfolder" (ngSubmit)="createFolder()">
          <label for="nf-name" class="sr-only">New folder name</label>
          <input #folderInput id="nf-name" class="input" placeholder="Folder name" [(ngModel)]="newFolderName" name="nf"
                 maxlength="120" required (keydown.escape)="toggleNewFolder()" />
          <button type="submit" class="btn primary" [class.btn-spin]="creating()" [disabled]="!newFolderName.trim() || creating()">Create</button>
          <button type="button" class="btn secondary" (click)="toggleNewFolder()">Cancel</button>
        </form>
      }

      @if (canEdit()) {
        <button type="button" class="dropzone" [class.drag]="dragging()" (click)="pickFiles()"
                (dragover)="onDragOver($event)" (dragleave)="dragging.set(false)" (drop)="onDrop($event)">
          <svg class="ico xl" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a1 1 0 0 1 1 1v9.6l3.3-3.3a1 1 0 1 1 1.4 1.4l-5 5a1 1 0 0 1-1.4 0l-5-5a1 1 0 1 1 1.4-1.4l3.3 3.3V4a1 1 0 0 1 1-1Z"/></svg>
          <strong>{{ dragging() ? 'Drop to upload' : 'Drop files here, click to choose, or paste' }}</strong>
          <small>Into {{ folderName() }} · up to {{ maxMb }} MB each</small>
        </button>
      }

      @if (uploads().length) {
        <ul class="uploads" aria-label="Uploads in progress">
          @for (u of uploads(); track u.ref) {
            <li [class.failed]="u.error">
              <span class="u-name" [title]="u.name">{{ u.name }}</span>
              @if (u.error) { <span class="u-err" role="alert">{{ u.error }}</span> }
              @else {
                <span class="bar" role="progressbar" [attr.aria-label]="'Uploading ' + u.name"
                      aria-valuemin="0" aria-valuemax="100" [attr.aria-valuenow]="u.progress"><span class="fill" [style.width.%]="u.progress"></span></span>
                <span class="pct" aria-hidden="true">{{ u.progress }}%</span>
              }
            </li>
          }
        </ul>
      }

      @if (error(); as msg) {
        <div class="banner" role="alert">
          <span class="grow">⚠️ {{ msg }}</span>
          @if (loadFailed()) { <button type="button" class="btn-sm btn-secondary" (click)="reload()">Retry</button> }
          <button type="button" class="icon-btn" aria-label="Dismiss message" (click)="error.set(null)">✕</button>
        </div>
      }
      <p class="sr-only" aria-live="polite">{{ liveStatus() }}</p>

      @if (loading()) {
        <app-loading-state mode="cards" [count]="6" title="Loading files…" />
      } @else if (view(); as v) {
        @if (v.folders.length || v.files.length) {
          <p class="summary">{{ v.folders.length }} folder{{ v.folders.length === 1 ? '' : 's' }} ·
            {{ v.files.length }} file{{ v.files.length === 1 ? '' : 's' }}@if (v.files.length) { · {{ size(totalBytes()) }} }</p>
        }
        @if (!v.folders.length && !v.files.length && !v.sharedWithMe.length) {
          <div class="empty card">
            <svg class="ico xl" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6a2 2 0 0 1 2-2h5l2 3h5a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6Z"/></svg>
            <strong>This folder is empty</strong>
            @if (canEdit()) { <span>Upload a file or create a folder to get started.</span> }
            @else { <span>Nothing has been added here yet.</span> }
          </div>
        }

        @if (v.folders.length) {
          <h2 class="section">Folders</h2>
          <ul class="grid">
            @for (f of v.folders; track f.id) {
              <li class="card folder">
                <button type="button" class="tile" (click)="open(f.id)" [attr.aria-label]="'Open folder ' + f.name">
                  <svg class="ico folder-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8l-2-2Z"/></svg>
                  @if (f.shareCount) { <span class="shared-tag" [title]="'Shared with ' + f.shareCount">👥 {{ f.shareCount }}</span> }
                </button>
                <div class="caption">
                  <span class="name" [title]="f.name">{{ f.name }}</span>
                </div>
                <div class="actions">
                  @if (canEdit()) {
                    <button type="button" class="icon-btn" (click)="renameFolder(f)" title="Rename" [attr.aria-label]="'Rename ' + f.name">
                      <svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4l10-10-4-4L4 16v4Zm14.7-11.3a1 1 0 0 0 0-1.4l-2-2a1 1 0 0 0-1.4 0L14 6.6 17.4 10l1.3-1.3Z"/></svg>
                    </button>
                  }
                  @if (canManage()) {
                    <button type="button" class="icon-btn" (click)="openShare(f, $event)" title="Share" [attr.aria-label]="'Share ' + f.name">
                      <svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8a3 3 0 1 0-2.8-4H15a3 3 0 0 0 .1 2l-6 3.5a3 3 0 1 0 0 5L15 18a3 3 0 1 0 .8-1.7L9.9 13a3 3 0 0 0 0-2l6-3.5c.5.9 1.4 1.5 2.4 1.5Z"/></svg>
                    </button>
                    <button type="button" class="icon-btn danger" (click)="deleteFolder(f)" title="Delete" [attr.aria-label]="'Delete ' + f.name">
                      <svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3h6a1 1 0 0 1 1 1v1h4a1 1 0 1 1 0 2h-1v12a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V7H4a1 1 0 0 1 0-2h4V4a1 1 0 0 1 1-1Z"/></svg>
                    </button>
                  }
                </div>
              </li>
            }
          </ul>
        }

        @if (v.sharedWithMe.length) {
          <h2 class="section">Shared with me</h2>
          <ul class="grid">
            @for (f of v.sharedWithMe; track f.id) {
              <li class="card folder">
                <button type="button" class="tile shared" (click)="open(f.id)" [attr.aria-label]="'Open shared folder ' + f.name">
                  <svg class="ico folder-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8l-2-2Z"/></svg>
                  <span class="shared-tag" aria-hidden="true">👥</span>
                </button>
                <div class="caption"><span class="name" [title]="f.name">{{ f.name }}</span></div>
              </li>
            }
          </ul>
        }

        @if (v.files.length) {
          <h2 class="section">Files</h2>
          <ul class="grid">
            @for (d of v.files; track d.id) {
              <li class="card">
                <button type="button" class="tile doc" [attr.data-kind]="kind(d).cls" (click)="preview(d, $event)"
                        [disabled]="busy().has(d.id)" [attr.aria-label]="(canPreview(d) ? 'Preview ' : 'Download ') + d.fileName">
                  <span class="type">{{ busy().has(d.id) ? '…' : kind(d).label }}</span>
                </button>
                <div class="caption">
                  <span class="name" [title]="d.fileName">{{ d.fileName }}</span>
                  <span class="meta">{{ size(d.size) }} · {{ d.createdAt | date:'mediumDate' }}</span>
                </div>
                <div class="actions">
                  <button type="button" class="icon-btn" (click)="downloadFile(d)" [disabled]="busy().has(d.id)"
                          title="Download" [attr.aria-label]="'Download ' + d.fileName">
                    <svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a1 1 0 0 1 1 1v9.6l3.3-3.3a1 1 0 1 1 1.4 1.4l-5 5a1 1 0 0 1-1.4 0l-5-5a1 1 0 1 1 1.4-1.4l3.3 3.3V4a1 1 0 0 1 1-1Zm-7 15a1 1 0 0 1 1-1h12a1 1 0 1 1 0 2H6a1 1 0 0 1-1-1Z"/></svg>
                  </button>
                  @if (canEdit()) {
                    <button type="button" class="icon-btn danger" (click)="deleteFile(d)" [disabled]="busy().has(d.id)"
                            title="Delete" [attr.aria-label]="'Delete ' + d.fileName">
                      <svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3h6a1 1 0 0 1 1 1v1h4a1 1 0 1 1 0 2h-1v12a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V7H4a1 1 0 0 1 0-2h4V4a1 1 0 0 1 1-1Z"/></svg>
                    </button>
                  }
                </div>
              </li>
            }
          </ul>
        }
      }
    </div>

    <!-- Preview overlay -->
    @if (previewFile(); as pf) {
      <div class="overlay" (click)="closePreview()">
        <div class="panel" role="dialog" aria-modal="true" aria-labelledby="pv-title" (click)="$event.stopPropagation()">
          <header class="p-head">
            <h2 class="p-title" id="pv-title" [title]="pf.fileName">{{ pf.fileName }}</h2>
            <span class="p-tools">
              <span class="meta">{{ size(pf.size) }}</span>
              <button type="button" class="btn secondary" (click)="downloadFile(pf)">Download</button>
              <button #dialogClose type="button" class="icon-btn" (click)="closePreview()" aria-label="Close preview" title="Close (Esc)">✕</button>
            </span>
          </header>
          <div class="p-body">
            @switch (previewKind()) {
              @case ('image') { <img [src]="previewUrl()" [alt]="pf.fileName" decoding="async" /> }
              @case ('pdf') { <iframe [src]="previewSafeUrl()" [title]="'Preview of ' + pf.fileName"></iframe> }
              @case ('text') { <pre tabindex="0">{{ previewText() }}</pre> }
            }
          </div>
        </div>
      </div>
    }

    <!-- Share dialog -->
    @if (shareFolder(); as sf) {
      <div class="overlay" (click)="closeShare()">
        <div class="panel narrow" role="dialog" aria-modal="true" aria-labelledby="sh-title" (click)="$event.stopPropagation()">
          <header class="p-head">
            <h2 class="p-title" id="sh-title">Share "{{ sf.name }}"</h2>
            <button #dialogClose type="button" class="icon-btn" (click)="closeShare()" aria-label="Close sharing" title="Close (Esc)">✕</button>
          </header>
          <div class="p-body pad">
            <p class="muted sm">People and groups you add can access this folder and everything inside it.</p>
            <form class="share-add" (ngSubmit)="addShare()">
              <div class="f">
                <label for="sh-type">Share with</label>
                <select id="sh-type" class="input" [(ngModel)]="addType" name="at" (ngModelChange)="addSubjectId=''">
                  <option value="user">Person</option>
                  <option value="group">Group</option>
                </select>
              </div>
              <div class="f grow">
                <label for="sh-subject">{{ addType === 'group' ? 'Group' : 'Person' }}</label>
                <select id="sh-subject" class="input" [(ngModel)]="addSubjectId" name="asid">
                  <option value="">Choose {{ addType === 'group' ? 'a group' : 'a person' }}…</option>
                  @if (addType === 'user') {
                    @for (u of availableUsers(); track u.id) { <option [value]="u.id">{{ u.displayName }} ({{ u.email }})</option> }
                  } @else {
                    @for (g of availableGroups(); track g.id) { <option [value]="g.id">{{ g.name }}</option> }
                  }
                </select>
              </div>
              <div class="f">
                <label for="sh-level">Access</label>
                <select id="sh-level" class="input" [(ngModel)]="addLevel" name="al">
                  <option value="viewer">Viewer</option>
                  <option value="editor">Editor</option>
                </select>
              </div>
              <button type="submit" class="btn primary" [class.btn-spin]="shareBusy()" [disabled]="!addSubjectId || shareBusy()">Add</button>
            </form>
            @if (shareError()) { <p class="banner" role="alert">{{ shareError() }}</p> }

            <h3 class="sub">People with access</h3>
            @if (sharesLoading()) {
              <app-loading-state mode="inline" [compact]="true" title="Loading…" />
            } @else if (shares().length) {
              <ul class="share-list">
                @for (s of shares(); track s.subjectType + s.subjectId) {
                  <li>
                    <span class="s-ico" aria-hidden="true">{{ s.subjectType === 'group' ? '👥' : '👤' }}</span>
                    <span class="s-name">{{ s.subjectName }}</span>
                    <span class="badge" [class.info]="s.level === 'editor'" [class.neutral]="s.level !== 'editor'">{{ s.level }}</span>
                    <button type="button" class="icon-btn danger" (click)="removeShare(s)" [disabled]="shareBusy()"
                            [attr.aria-label]="'Remove access for ' + s.subjectName" title="Remove">✕</button>
                  </li>
                }
              </ul>
            } @else { <p class="muted sm">Not shared with anyone yet.</p> }
          </div>
        </div>
      </div>
    }
  `,
  styles: [`
    .docs { padding: var(--space-6); max-width: var(--content-max); margin: 0 auto; }
    .head { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--space-4); margin-bottom: var(--space-4); flex-wrap: wrap; }
    .title-block { min-width: 0; }
    .crumbs ol { display: flex; align-items: center; gap: .1rem; flex-wrap: wrap; list-style: none; margin: var(--space-1) 0 0; padding: 0; }
    .crumbs li { display: inline-flex; align-items: center; gap: .1rem; }
    .crumb { background: none; border: none; color: var(--brand); cursor: pointer; padding: .2rem .4rem; border-radius: var(--radius-sm); font-size: var(--text-base); }
    .crumb:hover { background: var(--brand-soft); }
    .crumb[aria-current] { color: var(--text-strong); font-weight: 600; }
    .sep { color: var(--faint); }
    .tools { display: flex; gap: var(--space-2); flex-wrap: wrap; }
    .ico { width: 18px; height: 18px; fill: currentColor; flex: none; }
    .ico.xl { width: 40px; height: 40px; fill: color-mix(in srgb, var(--brand) 45%, var(--muted)); }
    .btn { display: inline-flex; align-items: center; gap: .45rem; border: 1px solid transparent; border-radius: var(--radius-sm); padding: .5rem .9rem; font-size: var(--text-base); cursor: pointer; }
    .btn.primary { background: var(--brand); color: var(--brand-text); }
    .btn.primary:hover:not(:disabled) { background: var(--brand-strong); }
    .btn.secondary { background: var(--surface); color: var(--text); border-color: var(--border-strong); }
    .btn.secondary:hover:not(:disabled) { background: var(--surface-2); }
    .btn:focus-visible, .tile:focus-visible, .crumb:focus-visible, .dropzone:focus-visible { outline: none; box-shadow: var(--focus-ring); }
    .btn:disabled { opacity: .5; cursor: default; }
    .newfolder { display: flex; gap: var(--space-2); margin-bottom: var(--space-4); max-width: 560px; }
    .newfolder .input { flex: 1; }
    .dropzone { width: 100%; display: flex; flex-direction: column; align-items: center; gap: .3rem; text-align: center; font: inherit;
      border: 2px dashed var(--border-strong); border-radius: var(--radius-lg); padding: var(--space-5); background: transparent;
      color: var(--muted); cursor: pointer; transition: var(--transition); margin-bottom: var(--space-4); }
    .dropzone:hover, .dropzone.drag { border-color: var(--brand); background: var(--brand-soft); }
    .dropzone strong { color: var(--text); }
    .uploads { list-style: none; margin: 0 0 var(--space-4); padding: 0; display: flex; flex-direction: column; gap: var(--space-2); }
    .uploads li { display: flex; align-items: center; gap: var(--space-3); background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-md); padding: .5rem .85rem; font-size: var(--text-base); }
    .uploads li.failed { border-color: var(--danger-border); background: var(--danger-soft); }
    .u-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .u-err { color: var(--danger); font-size: var(--text-sm); }
    .bar { width: 140px; height: 6px; background: var(--surface-3); border-radius: 99px; overflow: hidden; }
    .fill { display: block; height: 100%; background: var(--brand); transition: width .2s; }
    .pct { width: 4ch; text-align: right; color: var(--muted); font-variant-numeric: tabular-nums; }
    .banner { margin-bottom: var(--space-4); }
    .muted.sm { font-size: var(--text-sm); margin: 0; }
    .summary { margin: 0 0 var(--space-2); color: var(--muted); font-size: var(--text-sm); }
    .empty strong { color: var(--text); }
    .section { font-size: var(--text-xs); font-weight: 650; text-transform: uppercase; letter-spacing: .05em; color: var(--muted); margin: var(--space-5) 0 var(--space-2); }
    .grid { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-4); grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); }
    .card { padding: 0; overflow: hidden; display: flex; flex-direction: column; transition: box-shadow var(--transition), transform var(--transition); }
    .card:hover { box-shadow: var(--shadow-md); transform: translateY(-2px); }
    .tile { position: relative; height: 96px; width: 100%; border: none; cursor: pointer; display: flex; align-items: center; justify-content: center; }
    .tile:disabled { cursor: progress; }
    .folder .tile { background: var(--brand-soft); }
    .folder-ico { width: 44px; height: 44px; fill: color-mix(in srgb, var(--brand) 70%, var(--muted)); }
    .tile.shared { background: var(--info-soft); }
    .tile.shared .folder-ico { fill: color-mix(in srgb, var(--info) 70%, var(--muted)); }
    .shared-tag { position: absolute; top: 8px; right: 8px; font-size: var(--text-xs); background: var(--surface); border: 1px solid var(--border); border-radius: 99px; padding: .05rem .4rem; color: var(--muted); }
    /* Literal white on purpose: the tile gradients below are fixed saturated colours in every
       theme, so this label is not sitting on a themed surface. */
    .tile.doc .type { font-weight: 700; letter-spacing: .06em; color: #fff; font-size: 1.05rem; }
    .tile.doc[data-kind=img]   { background: linear-gradient(135deg,#3a8dde,#5ea9f0); }
    .tile.doc[data-kind=pdf]   { background: linear-gradient(135deg,var(--danger),#e06b64); }
    .tile.doc[data-kind=sheet] { background: linear-gradient(135deg,var(--success),#39a869); }
    .tile.doc[data-kind=doc]   { background: linear-gradient(135deg,#2b5dc0,#4a7ce0); }
    .tile.doc[data-kind=txt]   { background: linear-gradient(135deg,var(--muted),var(--muted)); }
    .tile.doc[data-kind=file]  { background: linear-gradient(135deg,#7a54c0,#9670d6); }
    .caption { display: flex; flex-direction: column; gap: .15rem; padding: .6rem .75rem; min-width: 0; }
    .name { font-weight: 600; font-size: var(--text-base); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .meta { color: var(--muted); font-size: var(--text-xs); }
    .actions { display: flex; gap: .35rem; padding: 0 .75rem .75rem; opacity: 0; transition: opacity var(--transition-fast); }
    .card:hover .actions, .card:focus-within .actions { opacity: 1; }
    /* Touch screens have no hover: the row actions must simply be there. */
    @media (hover: none) { .actions { opacity: 1; } }
    .icon-btn { color: var(--text); }
    .icon-btn:hover:not(:disabled) { border-color: var(--brand); color: var(--brand); }
    .icon-btn.danger:hover:not(:disabled) { border-color: var(--danger-border); color: var(--danger); background: var(--danger-soft); }
    .icon-btn:disabled { opacity: .5; cursor: default; }

    .overlay { position: fixed; inset: 0; z-index: 40; display: flex; align-items: center; justify-content: center;
      background: var(--overlay); backdrop-filter: blur(2px); padding: var(--space-5); }
    .panel { padding: 0; box-shadow: var(--shadow-lg); width: min(920px, 100%); max-height: 90vh; display: flex; flex-direction: column; overflow: hidden; }
    .panel.narrow { width: min(520px, 100%); }
    .p-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-4); padding: .75rem 1rem; border-bottom: 1px solid var(--border); }
    .p-title { margin: 0; font-size: var(--text-md); font-weight: 650; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .p-tools { display: flex; align-items: center; gap: var(--space-2); }
    .p-body { flex: 1; overflow: auto; display: flex; align-items: center; justify-content: center; background: var(--bg); }
    .p-body.pad { display: block; padding: var(--space-4); background: var(--surface); }
    .p-body img { max-width: 100%; max-height: 82vh; object-fit: contain; }
    .p-body iframe { width: 100%; height: 82vh; border: none; background: var(--surface); }
    .p-body pre { width: 100%; margin: 0; padding: var(--space-4); white-space: pre-wrap; word-break: break-word; font-family: var(--font-mono); font-size: var(--text-sm); color: var(--text); align-self: stretch; }
    .share-add { display: flex; gap: var(--space-2); margin: var(--space-3) 0; flex-wrap: wrap; align-items: flex-end; }
    .share-add .f { display: flex; flex-direction: column; gap: .25rem; }
    .share-add .f.grow { flex: 1; min-width: 160px; }
    .share-add label, .sub { font-size: var(--text-xs); font-weight: 600; color: var(--muted); }
    .sub { margin: var(--space-4) 0 var(--space-2); text-transform: uppercase; letter-spacing: .04em; }
    .share-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: .4rem; }
    .share-list li { display: flex; align-items: center; gap: var(--space-2); padding: .4rem .5rem; border: 1px solid var(--border); border-radius: var(--radius-md); }
    .share-list .badge { text-transform: capitalize; }
    .s-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    @media (max-width: 640px) {
      .docs { padding: var(--space-4); }
      .tools { width: 100%; }
      .tools .btn { flex: 1; justify-content: center; }
      .grid { grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: var(--space-3); }
      .share-add .f, .share-add .btn { flex: 1 1 100%; }
      .overlay { padding: var(--space-2); }
      .bar { width: 80px; }
    }
  `],
})
export class FilesComponent implements OnInit {
  private api = inject(FilesService);
  private usersApi = inject(UsersService);
  private rbac = inject(RbacService);
  private sanitizer = inject(DomSanitizer);

  readonly maxMb = 10;
  readonly maxBytes = 10 * 1024 * 1024;

  view = signal<BrowseView | null>(null);
  loading = signal(true);
  error = signal<string | null>(null);
  uploads = signal<UploadItem[]>([]);
  dragging = signal(false);
  busy = signal<Set<string>>(new Set());
  /** The folder listing itself failed — the banner then offers a retry. */
  loadFailed = signal(false);
  liveStatus = signal('');
  creating = signal(false);

  private readonly picker = viewChild<ElementRef<HTMLInputElement>>('picker');
  private readonly folderInput = viewChild<ElementRef<HTMLInputElement>>('folderInput');
  private readonly dialogClose = viewChild<ElementRef<HTMLButtonElement>>('dialogClose');
  /** Where focus goes back to when an overlay closes. */
  private returnFocus: HTMLElement | null = null;

  totalBytes = computed(() => (this.view()?.files ?? []).reduce((sum, f) => sum + f.size, 0));

  folderId = computed<string | null>(() => this.view()?.folderId ?? null);
  breadcrumb = computed<BreadcrumbItem[]>(() => this.view()?.breadcrumb ?? []);
  myAccess = computed<AccessLevel>(() => this.view()?.myAccess ?? 'viewer');
  canEdit = computed(() => this.myAccess() !== 'viewer');
  canManage = computed(() => this.myAccess() === 'owner');
  folderName = computed(() => {
    const bc = this.breadcrumb();
    return bc.length ? bc[bc.length - 1].name : 'My documents';
  });

  // New-folder inline form
  newFolderOpen = signal(false);
  newFolderName = '';

  // Preview overlay
  previewFile = signal<UserFile | null>(null);
  previewKind = signal<PreviewKind>('image');
  previewUrl = signal<string | null>(null);
  previewSafeUrl = signal<SafeResourceUrl | null>(null);
  previewText = signal<string>('');

  // Share dialog
  shareFolder = signal<FolderDto | null>(null);
  shares = signal<FolderShareDto[]>([]);
  users = signal<UserListItem[]>([]);
  groups = signal<GroupView[]>([]);
  addType: SubjectType = 'user';
  addSubjectId = '';
  addLevel: ShareLevel = 'viewer';
  shareError = signal<string | null>(null);
  shareBusy = signal(false);
  sharesLoading = signal(false);

  private uploadSeq = 0;

  ngOnInit(): void { this.open(null); }

  open(folderId: string | null): void {
    this.loading.set(true);
    this.error.set(null);
    this.loadFailed.set(false);
    this.newFolderOpen.set(false);
    this.api.browse(folderId).subscribe({
      next: v => { this.view.set(v); this.loading.set(false); },
      error: (e: HttpErrorResponse) => {
        this.loading.set(false);
        if (e.status === 404 && folderId) {
          this.open(null);
          this.error.set('That folder is no longer available.');
          return;
        }
        this.loadFailed.set(true);
        this.error.set('Could not load documents.');
      },
    });
  }

  reload(): void { this.open(this.folderId()); }

  currentAsFolder(): FolderDto {
    const bc = this.breadcrumb();
    const last = bc[bc.length - 1];
    return { id: last.id, name: last.name, parentId: null, shareCount: 0, createdAt: '' };
  }

  // ---- Folders ----
  toggleNewFolder(): void {
    this.newFolderName = '';
    this.newFolderOpen.update(v => !v);
    if (this.newFolderOpen()) setTimeout(() => this.folderInput()?.nativeElement.focus());
  }

  pickFiles(): void { this.picker()?.nativeElement.click(); }

  createFolder(): void {
    const name = this.newFolderName.trim();
    if (!name || this.creating()) return;
    this.creating.set(true);
    this.api.createFolder(name, this.folderId()).subscribe({
      next: () => {
        this.creating.set(false);
        this.newFolderOpen.set(false);
        this.liveStatus.set(`Folder ${name} created.`);
        this.reload();
      },
      error: (e: HttpErrorResponse) => {
        this.creating.set(false);
        this.error.set(e.error?.error ?? 'Could not create the folder.');
      },
    });
  }

  renameFolder(f: FolderDto): void {
    const name = prompt('Rename folder', f.name)?.trim();
    if (!name || name === f.name) return;
    this.api.renameFolder(f.id, name).subscribe({ next: () => this.reload(), error: () => this.error.set('Could not rename.') });
  }

  deleteFolder(f: FolderDto): void {
    if (!confirm(`Delete "${f.name}" and everything inside it? This cannot be undone.`)) return;
    this.api.deleteFolder(f.id).subscribe({ next: () => this.reload(), error: () => this.error.set('Could not delete the folder.') });
  }

  // ---- Uploads ----
  onDragOver(e: DragEvent): void { e.preventDefault(); if (!this.dragging()) this.dragging.set(true); }
  onDrop(e: DragEvent): void { e.preventDefault(); this.dragging.set(false); if (e.dataTransfer?.files?.length) this.uploadFiles(e.dataTransfer.files); }
  onPick(e: Event): void { const i = e.target as HTMLInputElement; if (i.files?.length) this.uploadFiles(i.files); i.value = ''; }

  @HostListener('document:paste', ['$event'])
  onPaste(e: ClipboardEvent): void {
    if (this.canEdit() && !this.previewFile() && !this.shareFolder() && e.clipboardData?.files?.length)
      this.uploadFiles(e.clipboardData.files);
  }

  private uploadFiles(list: FileList): void {
    this.error.set(null);
    Array.from(list).forEach(f => this.uploadOne(f));
  }

  private uploadOne(file: File): void {
    const ref = ++this.uploadSeq;
    this.uploads.update(u => [...u, { ref, name: file.name, progress: 0 }]);
    if (file.size > this.maxBytes) { this.setUpload(ref, { error: `Exceeds ${this.maxMb} MB.` }); this.dropLater(ref); return; }

    this.api.upload(file, this.folderId()).subscribe({
      next: ev => {
        if (ev.type === HttpEventType.UploadProgress && ev.total) this.setUpload(ref, { progress: Math.round((ev.loaded / ev.total) * 100) });
        else if (ev.type === HttpEventType.Response) {
          this.uploads.update(u => u.filter(x => x.ref !== ref));
          this.liveStatus.set(`Uploaded ${file.name}.`);
          this.reload();
        }
      },
      error: (e: HttpErrorResponse) => { this.setUpload(ref, { error: e.error?.error ?? 'Upload failed.' }); this.dropLater(ref); },
    });
  }

  private setUpload(ref: number, patch: Partial<UploadItem>): void { this.uploads.update(u => u.map(x => x.ref === ref ? { ...x, ...patch } : x)); }
  private dropLater(ref: number): void { setTimeout(() => this.uploads.update(u => u.filter(x => x.ref !== ref)), 6000); }

  // ---- Documents ----
  downloadFile(d: UserFile): void {
    this.busy.update(s => new Set(s).add(d.id));
    this.api.download(d.id).subscribe({
      next: blob => { this.saveBlob(blob, d.fileName); this.clearBusy(d.id); },
      error: () => { this.error.set(`Could not download ${d.fileName}.`); this.clearBusy(d.id); },
    });
  }

  deleteFile(d: UserFile): void {
    if (!confirm(`Delete ${d.fileName}? This cannot be undone.`)) return;
    this.busy.update(s => new Set(s).add(d.id));
    this.api.delete(d.id).subscribe({
      next: () => { this.clearBusy(d.id); this.liveStatus.set(`Deleted ${d.fileName}.`); this.reload(); },
      error: () => { this.clearBusy(d.id); this.error.set(`Could not delete ${d.fileName}.`); },
    });
  }

  private saveBlob(blob: Blob, name: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; a.click();
    URL.revokeObjectURL(url);
  }

  private clearBusy(id: string): void { this.busy.update(s => { const n = new Set(s); n.delete(id); return n; }); }

  // ---- Preview ----
  canPreview(d: UserFile): boolean { return !!this.toPreviewKind(d.contentType); }

  preview(d: UserFile, event?: Event): void {
    const pk = this.toPreviewKind(d.contentType);
    if (!pk) { this.downloadFile(d); return; } // no inline renderer → just download
    this.returnFocus = (event?.currentTarget as HTMLElement | null) ?? null;
    this.busy.update(s => new Set(s).add(d.id));
    this.api.download(d.id).subscribe({
      next: blob => {
        this.clearBusy(d.id);
        this.previewFile.set(d);
        this.focusDialog();
        this.previewKind.set(pk);
        if (pk === 'text') {
          blob.text().then(t => this.previewText.set(t.length > 200_000 ? t.slice(0, 200_000) + '\n…(truncated)' : t));
        } else {
          const url = URL.createObjectURL(blob);
          this.previewUrl.set(url);
          if (pk === 'pdf') this.previewSafeUrl.set(this.sanitizer.bypassSecurityTrustResourceUrl(url));
        }
      },
      error: () => { this.clearBusy(d.id); this.error.set(`Could not preview ${d.fileName}.`); },
    });
  }

  closePreview(): void {
    const url = this.previewUrl();
    if (url) URL.revokeObjectURL(url);
    this.previewUrl.set(null); this.previewSafeUrl.set(null); this.previewText.set(''); this.previewFile.set(null);
    this.restoreFocus();
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.previewFile()) this.closePreview();
    else if (this.shareFolder()) this.closeShare();
  }

  private focusDialog(): void { setTimeout(() => this.dialogClose()?.nativeElement.focus()); }

  private restoreFocus(): void {
    const target = this.returnFocus;
    this.returnFocus = null;
    if (target?.isConnected) setTimeout(() => target.focus());
  }

  private toPreviewKind(t: string): PreviewKind | null {
    if (t.startsWith('image/')) return 'image';
    if (t === 'application/pdf') return 'pdf';
    if (t.startsWith('text/')) return 'text';
    return null;
  }

  // ---- Sharing ----
  openShare(f: FolderDto, event?: Event): void {
    this.returnFocus = (event?.currentTarget as HTMLElement | null) ?? null;
    this.shareError.set(null);
    this.shareFolder.set(f);
    this.focusDialog();
    this.addType = 'user'; this.addSubjectId = ''; this.addLevel = 'viewer';
    this.loadShares(f.id);
    if (!this.users().length) this.usersApi.list().subscribe({ next: u => this.users.set(u), error: () => {} });
    if (!this.groups().length) this.rbac.listGroups().subscribe({ next: g => this.groups.set(g), error: () => {} });
  }

  closeShare(): void {
    this.shareFolder.set(null);
    this.shares.set([]);
    this.reload();
    this.restoreFocus();
  }

  private loadShares(id: string): void {
    this.sharesLoading.set(true);
    this.api.listShares(id).subscribe({
      next: s => { this.shares.set(s); this.sharesLoading.set(false); },
      error: () => {
        this.shares.set([]);
        this.sharesLoading.set(false);
        this.shareError.set('Could not load who this folder is shared with.');
      },
    });
  }

  availableUsers = computed(() => {
    const taken = new Set(this.shares().filter(s => s.subjectType === 'user').map(s => s.subjectId));
    return this.users().filter(u => !taken.has(u.id));
  });
  availableGroups = computed(() => {
    const taken = new Set(this.shares().filter(s => s.subjectType === 'group').map(s => s.subjectId));
    return this.groups().filter(g => !taken.has(g.id));
  });

  addShare(): void {
    const f = this.shareFolder();
    if (!f || !this.addSubjectId || this.shareBusy()) return;
    this.shareError.set(null);
    this.shareBusy.set(true);
    this.api.addShare(f.id, { subjectType: this.addType, subjectId: this.addSubjectId, level: this.addLevel }).subscribe({
      next: () => { this.shareBusy.set(false); this.addSubjectId = ''; this.liveStatus.set('Access added.'); this.loadShares(f.id); },
      error: (e: HttpErrorResponse) => { this.shareBusy.set(false); this.shareError.set(e.error?.error ?? 'Could not add the share.'); },
    });
  }

  removeShare(s: FolderShareDto): void {
    const f = this.shareFolder();
    if (!f || this.shareBusy()) return;
    this.shareError.set(null);
    this.shareBusy.set(true);
    this.api.removeShare(f.id, s.subjectType, s.subjectId).subscribe({
      next: () => { this.shareBusy.set(false); this.liveStatus.set(`Removed access for ${s.subjectName}.`); this.loadShares(f.id); },
      error: () => { this.shareBusy.set(false); this.shareError.set('Could not remove the share.'); },
    });
  }

  // ---- Helpers ----
  kind(f: UserFile): FileKind {
    const t = f.contentType;
    if (t.startsWith('image/')) return { label: 'IMG', cls: 'img' };
    if (t === 'application/pdf') return { label: 'PDF', cls: 'pdf' };
    if (t === 'text/csv' || t.includes('spreadsheet') || t === 'application/vnd.ms-excel') return { label: 'XLS', cls: 'sheet' };
    if (t.includes('word') || t === 'application/msword') return { label: 'DOC', cls: 'doc' };
    if (t.startsWith('text/')) return { label: 'TXT', cls: 'txt' };
    return { label: 'FILE', cls: 'file' };
  }

  size(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }
}
