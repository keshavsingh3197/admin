import { Component, ElementRef, HostListener, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { Observable } from 'rxjs';
import { FinanceService } from '../../core/services/finance.service';
import {
  AccountType, AssetClass, DebtType, Expense, ExpenseCategory, FamilyMember, FinancialGoal,
  Frequency, GoalPriority, Household, ImportTransactionsRequest, IncomeSource, IncomeType,
  InstrumentKind, Investment, Liability, PdfStatementPreview, Transaction, TransactionDirection,
} from '../../core/models/finance.models';
import { LoadingStateComponent } from '../../shared/loading-state.component';
import { I18nService } from '../../core/services/i18n.service';
import { LocaleFormat } from '../inbox/locale-format';

type Tab = 'household' | 'members' | 'income' | 'expenses' | 'investments' | 'liabilities' | 'goals' | 'transactions';

/** Internal column id -> translation-key suffix (admin.finance.col.*). */
const COL_KEYS: Record<string, string> = {
  Name: 'name', Relation: 'relation', Earning: 'earning', Label: 'label', Type: 'type', Frequency: 'frequency',
  Amount: 'amount', Active: 'active', Category: 'category', Essential: 'essential', Kind: 'kind', Class: 'class',
  Invested: 'invested', Current: 'current', SIP: 'sip', Outstanding: 'outstanding', 'Rate %': 'rate', EMI: 'emi',
  Target: 'target', Saved: 'saved', By: 'by', Priority: 'priority', Date: 'date', Description: 'description',
  Dir: 'dir', Account: 'account',
};

@Component({
  selector: 'app-finance-manage',
  imports: [FormsModule, RouterLink, LoadingStateComponent],
  template: `
    <div class="manage">
      <div class="fin-head">
        <div><h1 class="page-title">{{ t('admin.finance.manageTitle') }}</h1><p class="subtitle">{{ t('admin.finance.manageSubtitle') }}</p></div>
        <div class="head-actions">
          <a class="btn-secondary" routerLink="/finance">← {{ t('admin.nav.dashboard') }}</a>
          <button type="button" class="btn-secondary" (click)="exportXlsx()" [class.btn-spin]="exporting()" [disabled]="busy()">
            <span aria-hidden="true">⬇</span> {{ t('admin.finance.exportXlsx') }}</button>
        </div>
      </div>

      @if (errorMessage()) {
        <div class="banner" role="alert">
          <span class="grow">⚠️ {{ errorMessage() }}</span>
          @if (loadFailed() || failedLists().size) { <button type="button" class="btn-secondary btn-sm" (click)="retryLoad()">{{ t('common.actions.retry') }}</button> }
          <button type="button" class="icon-btn" [attr.aria-label]="t('admin.common.dismissMessage')" (click)="errorMessage.set(null)">✕</button>
        </div>
      }
      <p class="sr-only" aria-live="polite">{{ liveStatus() }}</p>

      <div class="tabs" role="tablist" [attr.aria-label]="t('admin.finance.dataTabs')" (keydown)="onTabKey($event)">
        @for (tb of tabs; track tb.key) {
          <button type="button" role="tab" class="tab" [id]="'fin-tab-' + tb.key" [class.active]="tab() === tb.key"
                  [attr.aria-selected]="tab() === tb.key" aria-controls="fin-panel" [tabindex]="tab() === tb.key ? 0 : -1"
                  (click)="setTab(tb.key)">{{ t(tb.label) }}
            @if (tb.key !== 'household' && countFor(tb.key) !== null) { <span class="tab-n">{{ fmt.number(countFor(tb.key)) }}</span> }
          </button>
        }
      </div>
      <div id="fin-panel" role="tabpanel" [attr.aria-labelledby]="'fin-tab-' + tab()">

      @if (tab() === 'household') {
        <form class="card narrow" (ngSubmit)="saveHousehold()">
          <h2 class="card-title">{{ t('admin.finance.tab.household') }}</h2>
          <div class="grid-2">
            <label class="field"><span>{{ t('common.label.name') }} <i class="req" aria-hidden="true">*</i></span>
              <input class="input" name="hname" required [(ngModel)]="household.name"></label>
            <label class="field"><span>{{ t('admin.finance.currency') }}</span>
              <input class="input code" name="hcur" maxlength="3" autocomplete="off" [(ngModel)]="household.currency" aria-describedby="cur-hint">
              <small id="cur-hint" class="hint">{{ t('admin.finance.currencyHint') }}</small></label>
          </div>
          <label class="field"><span>{{ t('admin.finance.efTarget') }}</span>
            <input class="input short" name="hef" type="number" min="0" max="36" [(ngModel)]="household.emergencyFundTargetMonths" aria-describedby="ef-hint">
            <small id="ef-hint" class="hint">{{ t('admin.finance.efHint') }}</small></label>
          <div class="form-actions">
            <button type="submit" class="btn-primary" [class.btn-spin]="busy()" [disabled]="busy() || !household.name.trim()">{{ t('admin.finance.saveHousehold') }}</button>
            @if (householdSaved()) { <span class="saved" role="status">✓ {{ t('common.state.saved') }}</span> }
          </div>
        </form>
      } @else {
        <div class="card">
          <div class="card-head">
            <h2>{{ currentLabel() }}</h2>
            <div class="head-actions">
              @if (tab() === 'transactions') { <button type="button" class="btn-secondary" (click)="openImport($event)"><span aria-hidden="true">⬆</span> {{ t('admin.finance.importStatement') }}</button> }
              <button type="button" class="btn-primary" (click)="openCreate($event)">+ {{ t('admin.finance.addItem', { item: singular() }) }}</button>
            </div>
          </div>
          @if (loading()) {
            <app-loading-state mode="table" [count]="4" [title]="t('admin.finance.loadingTab', { name: currentLabel().toLowerCase() })" />
          }
          @else {
            <div class="table-wrap">
              <table class="tbl">
                <caption class="sr-only">{{ currentLabel() }}</caption>
                <thead><tr>@for (c of columns(); track c) { <th scope="col" [class.num]="isNumCol(c)">{{ colLabel(c) }}</th> }<th scope="col"><span class="sr-only">{{ t('admin.common.actions') }}</span></th></tr></thead>
                <tbody>
                  @for (row of pagedRows(); track row.id) {
                    <tr>
                      @for (cell of rowCells(row); track $index) {
                        @let col = columns()[$index];
                        <td [class.num]="isNumCol(col)" [class.lead]="$index === 0">
                          @if (isBoolCol(col)) { <span class="badge" [class.ok]="cell === 'Yes'" [class.neutral]="cell !== 'Yes'">{{ t(cell === 'Yes' ? 'common.label.yes' : 'common.label.no') }}</span> }
                          @else if (col === 'Dir') { <span class="badge" [class.ok]="cell === 'Credit'" [class.warn]="cell !== 'Credit'">{{ t(cell === 'Credit' ? 'admin.finance.in' : 'admin.finance.out') }}</span> }
                          @else { {{ cell }} }
                        </td>
                      }
                      <td class="actions">
                        <button type="button" class="btn-secondary btn-sm" (click)="openEdit(row, $event)" [attr.aria-label]="t('admin.common.editItem', { name: rowName(row) })">{{ t('common.actions.edit') }}</button>
                        <button type="button" class="btn-danger btn-sm" (click)="remove(row)" [disabled]="deletingId() === row.id" [attr.aria-label]="t('admin.common.deleteItem', { name: rowName(row) })">{{ t('common.actions.delete') }}</button>
                      </td>
                    </tr>
                  } @empty {
                    <tr><td class="empty" [attr.colspan]="columns().length + 1">
                      @if (failedLists().has(tab())) {
                        <span>{{ t('admin.finance.err.loadList') }}</span>
                        <button type="button" class="btn-link" (click)="retryLoad()">{{ t('common.actions.retry') }}</button>
                      } @else {
                        <span>{{ t('admin.finance.noneYet', { name: currentLabel().toLowerCase() }) }}</span>
                        <button type="button" class="btn-link" (click)="openCreate($event)">{{ t('admin.finance.addFirst') }}</button>
                      }
                    </td></tr>
                  }
                </tbody>
              </table>
            </div>
            @if (pageInfo().total > 0) {
              <nav class="pager" [attr.aria-label]="t('admin.finance.pagesOf', { name: currentLabel() })">
                <span class="muted" aria-live="polite">{{ t('admin.finance.rangeOf', { start: fmt.number(pageInfo().start), end: fmt.number(pageInfo().end), total: fmt.number(pageInfo().total) }) }}</span>
                <span class="pager-btns">
                  <button type="button" class="btn-secondary btn-sm" (click)="prev()" [disabled]="!canPrev()">‹ {{ t('admin.common.previous') }}</button>
                  <button type="button" class="btn-secondary btn-sm" (click)="next()" [disabled]="!canNext()">{{ t('admin.common.next') }} ›</button>
                </span>
              </nav>
            }
          }
        </div>
      }
      </div>

      <!-- Add/edit modal -->
      @if (editing()) {
        <div class="scrim" (click)="close()">
          <form class="dialog" role="dialog" aria-modal="true" aria-labelledby="fin-dlg-title" novalidate
                (click)="$event.stopPropagation()" (ngSubmit)="save()">
            <h2 id="fin-dlg-title">{{ t(model.id ? 'admin.finance.editItem' : 'admin.finance.addItem', { item: singular() }) }}</h2>
            <p class="hint top"><i class="req" aria-hidden="true">*</i> {{ t('common.label.required') }}</p>

            @switch (tab()) {
              @case ('members') {
                <label class="field"><span>{{ t('common.label.name') }} <i class="req" aria-hidden="true">*</i></span><input class="input" name="name" required [attr.aria-invalid]="missing('name')" [(ngModel)]="model.name"></label>
                <div class="grid-2">
                  <label class="field"><span>{{ t('admin.finance.col.relation') }}</span><input class="input" name="relation" [(ngModel)]="model.relation" [placeholder]="t('admin.finance.relationPlaceholder')"></label>
                  <label class="field"><span>{{ t('admin.finance.dob') }}</span><input class="input" type="date" name="dateOfBirth" [(ngModel)]="model.dateOfBirth"></label>
                </div>
                <label class="check"><input type="checkbox" name="isEarning" [(ngModel)]="model.isEarning"> {{ t('admin.finance.earnsIncome') }}</label>
              }
              @case ('income') {
                <label class="field"><span>{{ t('admin.finance.col.label') }} <i class="req" aria-hidden="true">*</i></span><input class="input" name="label" required [attr.aria-invalid]="missing('label')" [(ngModel)]="model.label"></label>
                <div class="grid-2">
                  <label class="field"><span>{{ t('admin.finance.col.type') }}</span><select class="input" name="type" [(ngModel)]="model.type">@for (o of incomeTypes; track o) { <option [value]="o">{{ enumLabel('admin.finance.incomeType.', o) }}</option> }</select></label>
                  <label class="field"><span>{{ t('admin.finance.col.frequency') }}</span><select class="input" name="frequency" [(ngModel)]="model.frequency">@for (o of frequencies; track o) { <option [value]="o">{{ enumLabel('admin.finance.frequency.', o) }}</option> }</select></label>
                </div>
                <div class="grid-2">
                  <label class="field"><span>{{ t('admin.finance.col.amount') }}</span><input class="input" type="number" name="amount" [(ngModel)]="model.amount"></label>
                  <label class="check" style="align-self:end"><input type="checkbox" name="isActive" [(ngModel)]="model.isActive"> {{ t('admin.finance.col.active') }}</label>
                </div>
              }
              @case ('expenses') {
                <label class="field"><span>{{ t('admin.finance.col.label') }} <i class="req" aria-hidden="true">*</i></span><input class="input" name="label" required [attr.aria-invalid]="missing('label')" [(ngModel)]="model.label"></label>
                <div class="grid-2">
                  <label class="field"><span>{{ t('admin.finance.col.category') }}</span><select class="input" name="category" [(ngModel)]="model.category">@for (o of expenseCategories; track o) { <option [value]="o">{{ enumLabel('admin.finance.expenseCategory.', o) }}</option> }</select></label>
                  <label class="field"><span>{{ t('admin.finance.col.frequency') }}</span><select class="input" name="frequency" [(ngModel)]="model.frequency">@for (o of frequencies; track o) { <option [value]="o">{{ enumLabel('admin.finance.frequency.', o) }}</option> }</select></label>
                </div>
                <div class="grid-2">
                  <label class="field"><span>{{ t('admin.finance.col.amount') }}</span><input class="input" type="number" name="amount" [(ngModel)]="model.amount"></label>
                  <label class="check" style="align-self:end"><input type="checkbox" name="isEssential" [(ngModel)]="model.isEssential"> {{ t('admin.finance.essentialMustPay') }}</label>
                </div>
              }
              @case ('investments') {
                <label class="field"><span>{{ t('common.label.name') }} <i class="req" aria-hidden="true">*</i></span><input class="input" name="name" required [attr.aria-invalid]="missing('name')" [(ngModel)]="model.name"></label>
                <div class="grid-2">
                  <label class="field"><span>{{ t('admin.finance.col.kind') }}</span><select class="input" name="kind" [(ngModel)]="model.kind">@for (o of instrumentKinds; track o) { <option [value]="o">{{ enumLabel('admin.finance.instrument.', o) }}</option> }</select></label>
                  <label class="field"><span>{{ t('admin.finance.assetClassLabel') }}</span><select class="input" name="assetClass" [(ngModel)]="model.assetClass">@for (o of assetClasses; track o) { <option [value]="o">{{ enumLabel('admin.finance.assetClass.', o) }}</option> }</select></label>
                </div>
                <div class="grid-2">
                  <label class="field"><span>{{ t('admin.finance.col.account') }}</span><select class="input" name="accountType" [(ngModel)]="model.accountType">@for (o of accountTypes; track o) { <option [value]="o">{{ enumLabel('admin.finance.accountType.', o) }}</option> }</select></label>
                  <label class="field"><span>{{ t('admin.finance.sipOpt') }}</span><input class="input" type="number" name="sipMonthly" [(ngModel)]="model.sipMonthly"></label>
                </div>
                <div class="grid-2">
                  <label class="field"><span>{{ t('admin.finance.col.invested') }}</span><input class="input" type="number" name="investedAmount" [(ngModel)]="model.investedAmount"></label>
                  <label class="field"><span>{{ t('admin.finance.currentValue') }}</span><input class="input" type="number" name="currentValue" [(ngModel)]="model.currentValue"></label>
                </div>
                <label class="field"><span>{{ t('admin.finance.expectedReturnOpt') }}</span><input class="input" type="number" name="expectedReturnPct" [(ngModel)]="model.expectedReturnPct"></label>
              }
              @case ('liabilities') {
                <label class="field"><span>{{ t('common.label.name') }} <i class="req" aria-hidden="true">*</i></span><input class="input" name="name" required [attr.aria-invalid]="missing('name')" [(ngModel)]="model.name"></label>
                <div class="grid-2">
                  <label class="field"><span>{{ t('admin.finance.col.type') }}</span><select class="input" name="type" [(ngModel)]="model.type">@for (o of debtTypes; track o) { <option [value]="o">{{ enumLabel('admin.finance.debtType.', o) }}</option> }</select></label>
                  <label class="field"><span>{{ t('admin.finance.interestRate') }}</span><input class="input" type="number" name="interestRatePct" [(ngModel)]="model.interestRatePct"></label>
                </div>
                <div class="grid-2">
                  <label class="field"><span>{{ t('admin.finance.col.outstanding') }}</span><input class="input" type="number" name="outstanding" [(ngModel)]="model.outstanding"></label>
                  <label class="field"><span>{{ t('admin.finance.emiOpt') }}</span><input class="input" type="number" name="emiMonthly" [(ngModel)]="model.emiMonthly"></label>
                </div>
              }
              @case ('goals') {
                <label class="field"><span>{{ t('common.label.name') }} <i class="req" aria-hidden="true">*</i></span><input class="input" name="name" required [attr.aria-invalid]="missing('name')" [(ngModel)]="model.name"></label>
                <div class="grid-2">
                  <label class="field"><span>{{ t('admin.finance.targetAmount') }}</span><input class="input" type="number" name="targetAmount" [(ngModel)]="model.targetAmount"></label>
                  <label class="field"><span>{{ t('admin.finance.savedSoFar') }}</span><input class="input" type="number" name="currentSavings" [(ngModel)]="model.currentSavings"></label>
                </div>
                <div class="grid-2">
                  <label class="field"><span>{{ t('admin.finance.targetDate') }} <i class="req" aria-hidden="true">*</i></span><input class="input" type="date" name="targetDate" required [attr.aria-invalid]="missing('targetDate')" [(ngModel)]="model.targetDate"></label>
                  <label class="field"><span>{{ t('admin.finance.col.priority') }}</span><select class="input" name="priority" [(ngModel)]="model.priority">@for (o of priorities; track o) { <option [value]="o">{{ enumLabel('admin.finance.priority.', o) }}</option> }</select></label>
                </div>
              }
              @case ('transactions') {
                <div class="grid-2">
                  <label class="field"><span>{{ t('admin.finance.col.date') }} <i class="req" aria-hidden="true">*</i></span><input class="input" type="date" name="date" required [attr.aria-invalid]="missing('date')" [(ngModel)]="model.date"></label>
                  <label class="field"><span>{{ t('admin.finance.direction') }}</span><select class="input" name="direction" [(ngModel)]="model.direction">
                    <option value="Debit">{{ t('admin.finance.debitOut') }}</option><option value="Credit">{{ t('admin.finance.creditIn') }}</option></select></label>
                </div>
                <label class="field"><span>{{ t('admin.finance.col.description') }} <i class="req" aria-hidden="true">*</i></span><input class="input" name="description" required [attr.aria-invalid]="missing('description')" [(ngModel)]="model.description"></label>
                <div class="grid-2">
                  <label class="field"><span>{{ t('admin.finance.col.amount') }}</span><input class="input" type="number" name="amount" [(ngModel)]="model.amount"></label>
                  <label class="field"><span>{{ t('admin.finance.col.category') }}</span><input class="input" name="category" [(ngModel)]="model.category" [placeholder]="t('admin.finance.categoryPlaceholder')"></label>
                </div>
                <label class="field"><span>{{ t('admin.finance.col.account') }}</span><input class="input" name="account" [(ngModel)]="model.account" [placeholder]="t('admin.finance.accountPlaceholder')"></label>
              }
            }

            @if (usesMember()) {
              <div class="field">
                <label class="field-label" for="fin-member">{{ t('admin.finance.member') }}</label>
                <div class="member-row">
                  <select id="fin-member" class="input" name="memberId" [(ngModel)]="model.memberId">
                    <option [ngValue]="null">— {{ t('admin.finance.tab.household') }} —</option>
                    @for (mem of members(); track mem.id) { <option [ngValue]="mem.id">{{ mem.name }}</option> }
                  </select>
                  <button type="button" class="btn-secondary btn-sm" (click)="toggleAddMember()" [attr.aria-expanded]="addingMember()">+ {{ t('admin.finance.new') }}</button>
                </div>
                @if (addingMember()) {
                  <div class="member-row mt">
                    <label class="sr-only" for="fin-new-member">{{ t('admin.finance.newMemberName') }}</label>
                    <input id="fin-new-member" class="input" name="newMemberName" [(ngModel)]="newMemberName" [placeholder]="t('admin.finance.newMemberName')"
                           (keydown.enter)="$event.preventDefault(); addMemberInline()">
                    <button type="button" class="btn-primary btn-sm" (click)="addMemberInline()" [disabled]="busy() || !newMemberName.trim()">{{ t('common.actions.add') }}</button>
                  </div>
                }
              </div>
            }

            @if (formError()) { <p class="banner" role="alert">{{ formError() }}</p> }
            <div class="form-actions">
              <button type="submit" class="btn-primary" [class.btn-spin]="busy()" [disabled]="busy()">{{ model.id ? t('admin.common.saveChanges') : t('admin.finance.addItem', { item: singular() }) }}</button>
              <button type="button" class="btn-secondary" (click)="close()">{{ t('common.actions.cancel') }}</button>
            </div>
          </form>
        </div>
      }

      <!-- CSV import modal -->
      @if (importing()) {
        <div class="scrim" (click)="closeImport()">
          <div class="dialog wide" role="dialog" aria-modal="true" aria-labelledby="imp-title" (click)="$event.stopPropagation()">
            <h2 id="imp-title">{{ t('admin.finance.importTitle') }}</h2>
            <label class="field"><span>{{ t('admin.finance.statementFile') }}</span>
              <input #firstField class="input" type="file" accept=".csv,text/csv,.xlsx,.pdf,application/pdf"
                     (change)="onImportFile($event)"></label>

            @if (pdfFile()) {
              <!-- Bank PDFs are usually locked with a DOB/PAN-style password. It is sent with this one
                   request to read the file and is never stored, here or on the server. -->
              <p class="muted">{{ pdfFile()!.name }} — {{ t('admin.finance.pdfHint') }}</p>
              <div class="grid-2">
                <label class="field"><span>{{ t('admin.finance.pdfPassword') }}</span>
                  <input class="input" type="password" autocomplete="off" [(ngModel)]="pdfPassword"
                         [placeholder]="t('admin.finance.pdfPasswordPlaceholder')"></label>
                <div class="field">
                  <span>&nbsp;</span>
                  <button type="button" class="btn-secondary" (click)="readPdf()" [class.btn-spin]="busy()" [disabled]="busy()">
                    {{ t(pdfPreview() ? 'admin.finance.readAgain' : 'admin.finance.readStatement') }}</button>
                </div>
              </div>
            }

            @if (pdfPreview(); as p) {
              <p class="muted">{{ t('admin.finance.pdfSummary', { rows: fmt.number(p.totalRows), pages: fmt.number(p.pages), columns: fmt.number(p.columns) }) }}
                {{ t('admin.finance.pdfCheck') }}</p>
              <div class="preview-scroll">
                <table class="preview">
                  <thead><tr>@for (c of p.rows[0]; track $index) { <th>{{ $index }}</th> }</tr></thead>
                  <tbody>
                    @for (row of p.rows; track $index) {
                      <tr>@for (cell of row; track $index) { <td>{{ cell }}</td> }</tr>
                    }
                  </tbody>
                </table>
              </div>
            }

            @if (xlsxFile()) {
              <!-- We can't read an .xlsx in the browser without pulling in a parser, so the columns are
                   entered by hand here (0 = first column) and the server does the parsing. -->
              <p class="muted">{{ xlsxFile()!.name }} — {{ t('admin.finance.xlsxHint') }}</p>
              <div class="grid-2">
                <label class="field"><span>{{ t('admin.finance.dateColumn') }}</span>
                  <input class="input" type="number" min="0" [(ngModel)]="imp.dateColumn"></label>
                <label class="field"><span>{{ t('admin.finance.descriptionColumn') }}</span>
                  <input class="input" type="number" min="0" [(ngModel)]="imp.descriptionColumn"></label>
              </div>
              <label class="field"><span>{{ t('admin.finance.amountColumns') }}</span><select class="input" [(ngModel)]="amountMode">
                <option value="single">{{ t('admin.finance.singleAmount') }}</option>
                <option value="split">{{ t('admin.finance.splitAmount') }}</option></select></label>
              @if (amountMode === 'single') {
                <label class="field"><span>{{ t('admin.finance.amountColumn') }}</span>
                  <input class="input" type="number" min="0" [(ngModel)]="imp.amountColumn"></label>
              } @else {
                <div class="grid-2">
                  <label class="field"><span>{{ t('admin.finance.debitColumn') }}</span>
                    <input class="input" type="number" min="0" [(ngModel)]="imp.debitColumn"></label>
                  <label class="field"><span>{{ t('admin.finance.creditColumn') }}</span>
                    <input class="input" type="number" min="0" [(ngModel)]="imp.creditColumn"></label>
                </div>
              }
              <div class="grid-2">
                <label class="field"><span>{{ t('admin.finance.dateFormatOpt') }}</span><input class="input" [(ngModel)]="imp.dateFormat" placeholder="dd/MM/yyyy"></label>
                <label class="field"><span>{{ t('admin.finance.accountLabel') }}</span><input class="input" [(ngModel)]="imp.account" [placeholder]="t('admin.finance.accountPlaceholder')"></label>
              </div>
              <label class="check"><input type="checkbox" [(ngModel)]="imp.hasHeader"> {{ t('admin.finance.hasHeader') }}</label>
            }

            @if (csvColumns().length) {
              <p class="muted">{{ t('admin.finance.detectedColumns', { count: fmt.number(csvColumns().length) }) }}</p>
              <div class="grid-2">
                <label class="field"><span>{{ t('admin.finance.dateColumn') }}</span><select class="input" [(ngModel)]="imp.dateColumn">@for (c of csvColumns(); track c.index){<option [ngValue]="c.index">{{ c.label }}</option>}</select></label>
                <label class="field"><span>{{ t('admin.finance.descriptionColumn') }}</span><select class="input" [(ngModel)]="imp.descriptionColumn">@for (c of csvColumns(); track c.index){<option [ngValue]="c.index">{{ c.label }}</option>}</select></label>
              </div>
              <label class="field"><span>{{ t('admin.finance.amountColumns') }}</span><select class="input" [(ngModel)]="amountMode">
                <option value="single">{{ t('admin.finance.singleAmount') }}</option>
                <option value="split">{{ t('admin.finance.splitAmount') }}</option></select></label>
              @if (amountMode === 'single') {
                <label class="field"><span>{{ t('admin.finance.amountColumn') }}</span><select class="input" [(ngModel)]="imp.amountColumn">@for (c of csvColumns(); track c.index){<option [ngValue]="c.index">{{ c.label }}</option>}</select></label>
              } @else {
                <div class="grid-2">
                  <label class="field"><span>{{ t('admin.finance.debitColumn') }}</span><select class="input" [(ngModel)]="imp.debitColumn">@for (c of csvColumns(); track c.index){<option [ngValue]="c.index">{{ c.label }}</option>}</select></label>
                  <label class="field"><span>{{ t('admin.finance.creditColumn') }}</span><select class="input" [(ngModel)]="imp.creditColumn">@for (c of csvColumns(); track c.index){<option [ngValue]="c.index">{{ c.label }}</option>}</select></label>
                </div>
              }
              <div class="grid-2">
                <label class="field"><span>{{ t('admin.finance.dateFormatOpt') }}</span><input class="input" [(ngModel)]="imp.dateFormat" placeholder="dd/MM/yyyy"></label>
                <label class="field"><span>{{ t('admin.finance.accountLabel') }}</span><input class="input" [(ngModel)]="imp.account" [placeholder]="t('admin.finance.accountPlaceholder')"></label>
              </div>
              <label class="check"><input type="checkbox" [(ngModel)]="imp.hasHeader"> {{ t('admin.finance.hasHeader') }}</label>
            }
            @if (formError()) { <p class="banner" role="alert">{{ formError() }}</p> }
            @if (importMsg()) { <p class="banner ok" role="status">{{ importMsg() }}</p> }
            <div class="form-actions">
              <button type="button" class="btn-primary" (click)="submitImport()" [class.btn-spin]="busy()"
                      [disabled]="busy() || (!imp.csvText && !xlsxFile() && !pdfPreview())">{{ t('common.actions.import') }}</button>
              <button type="button" class="btn-secondary" (click)="closeImport()">{{ t(importMsg() ? 'admin.common.done' : 'common.actions.cancel') }}</button>
            </div>
          </div>
        </div>
      }
    </div>
  `,
  styles: [`
    .manage { padding: 2rem; max-width: var(--content-max); margin: 0 auto; }
    .fin-head { display:flex; justify-content:space-between; align-items:flex-start; gap:1rem; margin-bottom:1.25rem; flex-wrap:wrap; }
    .head-actions { display:flex; gap:0.5rem; align-items:center; flex-wrap:wrap; }
    .banner { margin-bottom:1rem; }
    .subtitle { color:var(--muted); margin:0.25rem 0 0; }
    .tabs { display:flex; flex-wrap:wrap; gap:0.4rem; margin-bottom:1.1rem; }
    .tab { display:inline-flex; align-items:center; gap:.35rem; padding:0.45rem 0.85rem; border:1px solid var(--border); background:var(--surface); color:var(--text);
      border-radius:99px; font-size:0.85rem; font-weight:600; cursor:pointer; white-space:nowrap; }
    .tab:hover { border-color:var(--border-strong); }
    .tab:focus-visible { outline:none; box-shadow:var(--focus-ring); }
    .tab.active { background:var(--brand); color:var(--brand-text); border-color:var(--brand); }
    .tab-n { font-size:.7rem; font-weight:700; min-width:1.2rem; padding:0 .3rem; border-radius:99px; background:var(--surface-2); color:var(--muted); text-align:center; }
    .tab.active .tab-n { background:var(--brand-text); color:var(--brand); }
    .card { padding:1.25rem; }
    .card.narrow { max-width:640px; }
    .card-title { margin:0 0 1rem; font-size:1.05rem; }
    .card-head { display:flex; justify-content:space-between; align-items:center; margin-bottom:1rem; gap:0.75rem; flex-wrap:wrap; }
    .card-head h2 { margin:0; font-size:1.05rem; color:var(--text); }
    .muted { color:var(--muted); }
    .table-wrap { padding:0; box-shadow:none; max-height:70vh; overflow:auto; }
    .tbl thead th { position:sticky; top:0; z-index:1; }
    .tbl .num { text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; }
    .tbl td.lead { font-weight:600; }
    td.empty { color:var(--muted); text-align:center; padding:2rem 1rem; }
    td.empty .btn-link { margin-left:.4rem; }
    td.actions { text-align:right; white-space:nowrap; }
    .pager { display:flex; justify-content:space-between; align-items:center; margin-top:0.9rem; }
    .pager-btns { display:flex; gap:0.4rem; }
    .field { display:block; margin-bottom:0.85rem; } .field > span { display:block; font-size:0.82rem; color:var(--muted); margin-bottom:0.25rem; }
    .input { display:block; width:100%; box-sizing:border-box; }
    .input[aria-invalid='true'] { border-color:var(--danger); }
    .input.code { text-transform:uppercase; max-width:8rem; }
    .input.short { max-width:10rem; }
    .hint { display:block; margin-top:.25rem; } .hint.top { margin:-.5rem 0 .9rem; }
    .req { color:var(--danger); font-style:normal; }
    .saved { color:var(--success); font-weight:600; font-size:.88rem; }
    .mt { margin-top:.4rem; }
    .member-row { display:flex; gap:0.5rem; align-items:center; }
    .member-row .input { flex:1; }
    .check { display:flex; align-items:center; gap:0.4rem; font-size:0.9rem; color:var(--text); margin-bottom:0.5rem; }
    .grid-2 { display:grid; grid-template-columns:1fr 1fr; gap:0.75rem; }
    @media (max-width:560px){ .grid-2{ grid-template-columns:1fr; } }
    .form-actions { display:flex; gap:0.6rem; margin-top:0.75rem; align-items:center; flex-wrap:wrap; }
    a.btn-secondary { text-decoration:none; }
    .btn-danger { background:transparent; border-color:var(--danger-border); color:var(--danger); }
    .btn-danger:hover:not(:disabled) { background:var(--danger-soft); filter:none; }
    .actions .btn-sm + .btn-sm { margin-left:0.3rem; }
    .scrim { position:fixed; inset:0; background:var(--overlay); display:flex; align-items:center; justify-content:center; z-index:1000; padding:1rem; }
    .dialog { background:var(--surface); color:var(--text); border:1px solid var(--border); border-radius:var(--radius-lg);
      padding:1.5rem; width:100%; max-width:540px; max-height:90vh; overflow-y:auto; box-shadow:var(--shadow-lg); margin:0; }
    .dialog.wide { max-width:640px; }
    .dialog h2 { margin:0 0 1rem; color:var(--text); }
    .preview-scroll { max-height:220px; overflow:auto; border:1px solid var(--border); border-radius:6px; margin-bottom:0.75rem; }
    .preview { border-collapse:collapse; width:100%; font-size:0.74rem; }
    .preview th, .preview td { border-bottom:1px solid var(--border); border-right:1px solid var(--border);
      padding:0.25rem 0.4rem; text-align:left; white-space:nowrap; max-width:16rem; overflow:hidden; text-overflow:ellipsis; }
    .preview th { position:sticky; top:0; background:var(--surface); color:var(--muted); font-weight:600; }
    @media (max-width:640px) {
      .manage { padding:1rem; }
      .tabs { flex-wrap:nowrap; overflow-x:auto; padding-bottom:4px; }
      .form-actions > button { flex:1; }
    }
  `],
})
export class FinanceManageComponent implements OnInit {
  private api = inject(FinanceService);
  private readonly i18n = inject(I18nService);
  /** Template shorthand; a method call (not a pure pipe) so a language switch re-renders in place. */
  protected readonly t = (key: string, params?: Record<string, string | number>) => this.i18n.t(key, params);
  protected readonly fmt = new LocaleFormat(this.i18n);

  /** Translates a server enum value via `prefix + value`; an unknown value falls back to its spaced form. */
  enumLabel(prefix: string, value: string | null | undefined): string {
    if (!value) return '';
    const key = prefix + value;
    const text = this.t(key);
    return text === key ? this.label(value) : text;
  }

  /** Column header text; the column ids themselves stay stable because the cell logic keys off them. */
  colLabel(col: string): string { return this.t('admin.finance.col.' + COL_KEYS[col]); }

  readonly tabs: { key: Tab; label: string }[] = [
    // `label` is a translation key.
    { key: 'household', label: 'admin.finance.tab.household' }, { key: 'members', label: 'admin.finance.tab.members' },
    { key: 'income', label: 'admin.finance.tab.income' }, { key: 'expenses', label: 'admin.finance.tab.expenses' },
    { key: 'investments', label: 'admin.finance.tab.investments' }, { key: 'liabilities', label: 'admin.finance.tab.liabilities' },
    { key: 'goals', label: 'admin.finance.tab.goals' }, { key: 'transactions', label: 'admin.finance.tab.transactions' },
  ];

  readonly frequencies: Frequency[] = ['Monthly', 'Quarterly', 'Annual', 'OneOff'];
  readonly incomeTypes: IncomeType[] = ['Salary', 'Business', 'Rental', 'Interest', 'Dividend', 'Pension', 'Other'];
  readonly expenseCategories: ExpenseCategory[] =
    ['Housing', 'Utilities', 'Groceries', 'Transport', 'Healthcare', 'Education', 'Insurance', 'Lifestyle', 'Other'];
  readonly assetClasses: AssetClass[] = ['Equity', 'Debt', 'Gold', 'RealEstate', 'Cash', 'Crypto', 'Other'];
  readonly instrumentKinds: InstrumentKind[] =
    ['MutualFund', 'Stock', 'ProvidentFund', 'Nps', 'FixedDeposit', 'RecurringDeposit', 'Bond',
     'GoldPhysical', 'GoldDigital', 'InsurancePolicy', 'RealEstate', 'Crypto', 'Cash', 'Other'];
  readonly accountTypes: AccountType[] = ['Taxable', 'Retirement', 'TaxAdvantaged'];
  readonly debtTypes: DebtType[] = ['Home', 'Auto', 'Personal', 'CreditCard', 'Education', 'Gold', 'Business', 'Other'];
  readonly priorities: GoalPriority[] = ['Low', 'Medium', 'High'];
  private readonly memberTabs: Tab[] = ['income', 'expenses', 'investments', 'liabilities', 'transactions'];

  tab = signal<Tab>('household');
  loading = signal(true);
  editing = signal(false);
  busy = signal(false);
  exporting = signal(false);
  errorMessage = signal<string | null>(null);
  /** Errors from a dialog are shown inside it — a page banner would sit hidden behind the scrim. */
  formError = signal<string | null>(null);
  /** Set when Save was pressed, so required fields only turn red after a real attempt. */
  submitted = signal(false);
  loadFailed = signal(false);
  /** Lists whose last load failed, so their table says so instead of a false "Nothing here yet". */
  failedLists = signal<Set<Tab>>(new Set());
  householdSaved = signal(false);
  deletingId = signal<string | null>(null);
  liveStatus = signal('');
  model: any = {};
  private readonly firstField = viewChild<ElementRef<HTMLElement>>('firstField');
  /** Where focus goes back to when a dialog closes. */
  private returnFocus: HTMLElement | null = null;
  private readonly numCols = new Set(['Amount', 'Invested', 'Current', 'SIP', 'Outstanding', 'Rate %', 'EMI', 'Target', 'Saved']);
  private readonly boolCols = new Set(['Earning', 'Active', 'Essential']);

  household: Household = { id: '', name: 'My Household', currency: 'INR', emergencyFundTargetMonths: 6 };
  members = signal<FamilyMember[]>([]);
  income = signal<IncomeSource[]>([]);
  expenses = signal<Expense[]>([]);
  investments = signal<Investment[]>([]);
  liabilities = signal<Liability[]>([]);
  goals = signal<FinancialGoal[]>([]);

  // Client-side pagination for the small collections.
  page = signal(0);
  readonly pageSize = 10;

  // Server-side pagination for the (potentially large) transactions ledger.
  transactions = signal<Transaction[]>([]);
  txTotal = signal(0);
  txSkip = signal(0);
  readonly txLimit = 25;

  // Inline "add member" inside a picker.
  addingMember = signal(false);
  newMemberName = '';

  // Statement import dialog state. CSV is parsed here for the column picker; .xlsx is sent as-is and
  // parsed server-side, so its columns are entered by hand. A PDF is read server-side first — the
  // preview it returns supplies the column picker, since a PDF has no header row to detect.
  importing = signal(false);
  importMsg = signal<string | null>(null);
  amountMode: 'single' | 'split' = 'single';
  csvColumns = signal<{ index: number; label: string }[]>([]);
  xlsxFile = signal<File | null>(null);
  pdfFile = signal<File | null>(null);
  pdfPreview = signal<PdfStatementPreview | null>(null);
  /** Held only for the life of this dialog — never persisted, never sent anywhere else. */
  pdfPassword = '';
  imp: ImportTransactionsRequest = this.blankImport();

  ngOnInit(): void { this.loadAll(); }

  isNumCol(c: string): boolean { return this.numCols.has(c); }
  isBoolCol(c: string): boolean { return this.boolCols.has(c); }
  rowName(r: any): string { return r.name ?? r.label ?? r.description ?? this.t('admin.finance.item'); }

  /** Row count shown on each tab; transactions use the server total once it is known. */
  countFor(t: Tab): number | null {
    switch (t) {
      case 'members': return this.members().length;
      case 'income': return this.income().length;
      case 'expenses': return this.expenses().length;
      case 'investments': return this.investments().length;
      case 'liabilities': return this.liabilities().length;
      case 'goals': return this.goals().length;
      case 'transactions': return this.txTotal() || null;
      default: return null;
    }
  }

  /** True when a required field is empty after a save attempt. */
  missing(field: string): boolean {
    if (!this.submitted()) return false;
    const v = this.model?.[field];
    return typeof v === 'string' ? !v.trim() : v === null || v === undefined || v === '';
  }

  retryLoad(): void {
    this.errorMessage.set(null);
    this.loadAll();
  }

  /** Arrow keys move between tabs, as the ARIA tabs pattern expects. */
  onTabKey(event: KeyboardEvent): void {
    const keys = this.tabs.map(t => t.key);
    const i = keys.indexOf(this.tab());
    let next = -1;
    if (event.key === 'ArrowRight') next = (i + 1) % keys.length;
    else if (event.key === 'ArrowLeft') next = (i - 1 + keys.length) % keys.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = keys.length - 1;
    if (next < 0) return;
    event.preventDefault();
    this.setTab(keys[next]);
    setTimeout(() => document.getElementById('fin-tab-' + keys[next])?.focus());
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.importing()) this.closeImport();
    else if (this.editing()) this.close();
  }

  private openDialog(event?: Event): void {
    this.returnFocus = event?.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    this.formError.set(null);
    this.submitted.set(false);
    setTimeout(() => {
      const first = this.firstField()?.nativeElement
        ?? document.querySelector<HTMLElement>('.dialog input:not([type=checkbox]), .dialog select');
      first?.focus();
    });
  }

  private restoreFocus(): void {
    const target = this.returnFocus;
    this.returnFocus = null;
    if (target?.isConnected) setTimeout(() => target.focus());
  }

  loadAll(): void {
    this.loading.set(true);
    this.loadFailed.set(false);
    this.errorMessage.set(null);
    this.failedLists.set(new Set());
    this.api.getHousehold().subscribe({
      next: h => this.household = h,
      error: () => { this.loadFailed.set(true); this.fail('admin.finance.fail.household'); },
    });

    // Every list reports its own failure, and the spinner waits for all of them — not just the last.
    const lists: { tab: Tab; failKey: string; load: () => Observable<any[]>; set: (v: any[]) => void }[] = [
      { tab: 'members', failKey: 'admin.finance.fail.members', load: () => this.api.listMembers(), set: v => this.members.set(v) },
      { tab: 'income', failKey: 'admin.finance.fail.income', load: () => this.api.listIncome(), set: v => this.income.set(v) },
      { tab: 'expenses', failKey: 'admin.finance.fail.expenses', load: () => this.api.listExpenses(), set: v => this.expenses.set(v) },
      { tab: 'investments', failKey: 'admin.finance.fail.investments', load: () => this.api.listInvestments(), set: v => this.investments.set(v) },
      { tab: 'liabilities', failKey: 'admin.finance.fail.liabilities', load: () => this.api.listLiabilities(), set: v => this.liabilities.set(v) },
      { tab: 'goals', failKey: 'admin.finance.fail.goals', load: () => this.api.listGoals(), set: v => this.goals.set(v) },
    ];
    let pending = lists.length;
    const settle = () => { if (--pending === 0) this.loading.set(false); };
    for (const list of lists) {
      list.load().subscribe({
        next: v => { list.set(v); settle(); },
        error: () => {
          this.loadFailed.set(true);
          this.failedLists.update(s => new Set(s).add(list.tab));
          this.fail(list.failKey);
          settle();
        },
      });
    }
    if (this.tab() === 'transactions') this.loadTransactions();
  }

  loadTransactions(): void {
    this.api.listTransactions(this.txSkip(), this.txLimit).subscribe({
      next: r => {
        this.transactions.set(r.items); this.txTotal.set(r.total);
        this.failedLists.update(s => { const n = new Set(s); n.delete('transactions'); return n; });
      },
      error: () => {
        this.loadFailed.set(true);
        this.failedLists.update(s => new Set(s).add('transactions'));
        this.fail('admin.finance.fail.transactions');
      },
    });
  }

  setTab(t: Tab): void {
    this.tab.set(t);
    this.page.set(0);
    if (t === 'transactions') { this.txSkip.set(0); this.loadTransactions(); }
  }

  currentLabel = computed(() => {
    const key = this.tabs.find(tb => tb.key === this.tab())?.label;
    return key ? this.t(key) : '';
  });
  /** Lower-case singular noun for the current tab ("expense" / its Hindi form). */
  singular = computed(() => this.t('admin.finance.singular.' + this.tab()));
  usesMember = computed(() => this.memberTabs.includes(this.tab()));

  /** Humanises enum-ish option values, e.g. GoldPhysical → "Gold Physical". */
  label(v: string): string { return v.replace(/([a-z])([A-Z])/g, '$1 $2'); }

  rows(): any[] {
    switch (this.tab()) {
      case 'members': return this.members();
      case 'income': return this.income();
      case 'expenses': return this.expenses();
      case 'investments': return this.investments();
      case 'liabilities': return this.liabilities();
      case 'goals': return this.goals();
      case 'transactions': return this.transactions();
      default: return [];
    }
  }

  pagedRows = computed(() => {
    if (this.tab() === 'transactions') return this.transactions();
    const all = this.rows();
    const start = this.page() * this.pageSize;
    return all.slice(start, start + this.pageSize);
  });

  pageInfo = computed(() => {
    if (this.tab() === 'transactions') {
      const total = this.txTotal(); const start = this.txSkip();
      return { start: total ? start + 1 : 0, end: Math.min(start + this.txLimit, total), total };
    }
    const total = this.rows().length; const start = this.page() * this.pageSize;
    return { start: total ? start + 1 : 0, end: Math.min(start + this.pageSize, total), total };
  });
  canPrev = computed(() => this.tab() === 'transactions' ? this.txSkip() > 0 : this.page() > 0);
  canNext = computed(() => this.tab() === 'transactions'
    ? this.txSkip() + this.txLimit < this.txTotal()
    : (this.page() + 1) * this.pageSize < this.rows().length);
  prev(): void {
    if (this.tab() === 'transactions') { this.txSkip.set(Math.max(0, this.txSkip() - this.txLimit)); this.loadTransactions(); }
    else this.page.update(p => Math.max(0, p - 1));
  }
  next(): void {
    if (this.tab() === 'transactions') { this.txSkip.update(s => s + this.txLimit); this.loadTransactions(); }
    else this.page.update(p => p + 1);
  }

  columns(): string[] {
    switch (this.tab()) {
      case 'members': return ['Name', 'Relation', 'Earning'];
      case 'income': return ['Label', 'Type', 'Frequency', 'Amount', 'Active'];
      case 'expenses': return ['Label', 'Category', 'Frequency', 'Amount', 'Essential'];
      case 'investments': return ['Name', 'Kind', 'Class', 'Invested', 'Current', 'SIP'];
      case 'liabilities': return ['Name', 'Type', 'Outstanding', 'Rate %', 'EMI'];
      case 'goals': return ['Name', 'Target', 'Saved', 'By', 'Priority'];
      case 'transactions': return ['Date', 'Description', 'Dir', 'Amount', 'Category', 'Account'];
      default: return [];
    }
  }

  rowCells(r: any): string[] {
    const n = (v: any) => (v || v === 0) ? this.fmt.number(Number(v), 2) : '—';
    // 'Yes'/'No' are internal markers the template styles and translates.
    const yn = (v: any) => v ? 'Yes' : 'No';
    const d = (v: any) => v ? this.fmt.date(String(v).slice(0, 10) + 'T00:00:00', 'date') : '—';
    const e = (prefix: string, v: any) => this.enumLabel('admin.finance.' + prefix + '.', v);
    switch (this.tab()) {
      case 'members': return [r.name, r.relation ?? '—', yn(r.isEarning)];
      case 'income': return [r.label, e('incomeType', r.type), e('frequency', r.frequency), n(r.amount), yn(r.isActive)];
      case 'expenses': return [r.label, e('expenseCategory', r.category), e('frequency', r.frequency), n(r.amount), yn(r.isEssential)];
      case 'investments': return [r.name, e('instrument', r.kind), e('assetClass', r.assetClass), n(r.investedAmount), n(r.currentValue), r.sipMonthly ? n(r.sipMonthly) : '—'];
      case 'liabilities': return [r.name, e('debtType', r.type), n(r.outstanding), this.fmt.number(Number(r.interestRatePct), 2), r.emiMonthly ? n(r.emiMonthly) : '—'];
      case 'goals': return [r.name, n(r.targetAmount), n(r.currentSavings), d(r.targetDate), e('priority', r.priority)];
      case 'transactions': return [d(r.date), r.description, r.direction, n(r.amount), r.category ?? '—', r.account ?? '—'];
      default: return [];
    }
  }

  openCreate(event?: Event): void {
    this.model = this.blank();
    this.addingMember.set(false);
    this.editing.set(true);
    this.openDialog(event);
  }
  openEdit(row: any, event?: Event): void {
    this.model = { ...row };
    if (this.model.dateOfBirth) this.model.dateOfBirth = String(this.model.dateOfBirth).slice(0, 10);
    if (this.model.targetDate) this.model.targetDate = String(this.model.targetDate).slice(0, 10);
    if (this.model.date) this.model.date = String(this.model.date).slice(0, 10);
    this.addingMember.set(false);
    this.editing.set(true);
    this.openDialog(event);
  }
  close(): void {
    if (this.busy()) return;
    this.editing.set(false);
    this.restoreFocus();
  }

  toggleAddMember(): void { this.addingMember.update(v => !v); this.newMemberName = ''; }
  addMemberInline(): void {
    const name = this.newMemberName.trim();
    if (!name) return;
    this.busy.set(true);
    this.formError.set(null);
    this.api.createMember({ name, isEarning: false }).subscribe({
      next: m => {
        this.busy.set(false);
        this.api.listMembers().subscribe({ next: v => this.members.set(v) });
        this.model.memberId = m.id;
        this.addingMember.set(false);
        this.newMemberName = '';
      },
      error: () => { this.busy.set(false); this.formError.set(this.t('admin.finance.err.addMember')); },
    });
  }

  saveHousehold(): void {
    if (this.busy() || !this.household.name.trim()) return;
    this.householdSaved.set(false);
    this.busy.set(true);
    this.api.updateHousehold({
      name: this.household.name, currency: this.household.currency,
      emergencyFundTargetMonths: Number(this.household.emergencyFundTargetMonths) || 0,
    }).subscribe({
      next: h => {
        this.household = h;
        this.busy.set(false);
        this.householdSaved.set(true);
        setTimeout(() => this.householdSaved.set(false), 3000);
      },
      error: () => { this.busy.set(false); this.fail('admin.finance.fail.saveHousehold'); },
    });
  }

  save(): void {
    if (this.busy()) return;
    const kind = this.tab();
    this.submitted.set(true);
    const body = this.buildBody(kind);
    if (!body) {
      this.formError.set(this.t('admin.finance.err.required'));
      setTimeout(() => document.querySelector<HTMLElement>('.dialog [aria-invalid=true]')?.focus());
      return;
    }
    this.formError.set(null);
    this.busy.set(true);
    const wasEdit = !!this.model.id;
    this.dispatch(kind, this.model.id, body).subscribe({
      next: () => {
        this.busy.set(false);
        this.close();
        this.errorMessage.set(null);
        this.liveStatus.set(this.t(wasEdit ? 'admin.finance.itemUpdated' : 'admin.finance.itemAdded', { item: this.singular() }));
        this.reloadCurrent();
      },
      error: () => { this.busy.set(false); this.formError.set(this.t('admin.finance.err.save')); },
    });
  }

  remove(row: any): void {
    if (!confirm(this.t('admin.finance.confirmDelete', { name: this.rowName(row) }))) return;
    this.deletingId.set(row.id);
    this.dispatchDelete(this.tab(), row.id).subscribe({
      next: () => { this.deletingId.set(null); this.liveStatus.set(this.t('admin.shortLinks.deleted', { code: this.rowName(row) })); this.reloadCurrent(); },
      error: () => { this.deletingId.set(null); this.fail('admin.finance.fail.delete'); },
    });
  }

  private reloadCurrent(): void {
    if (this.tab() === 'transactions') this.loadTransactions();
    else this.loadAll();
  }

  exportXlsx(): void {
    this.busy.set(true);
    this.exporting.set(true);
    this.api.exportXlsx().subscribe({
      next: blob => {
        this.busy.set(false);
        this.exporting.set(false);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = 'finance-export.xlsx';
        a.click();
        URL.revokeObjectURL(url);
      },
      error: () => { this.busy.set(false); this.exporting.set(false); this.fail('admin.finance.fail.export'); },
    });
  }

  // ---- CSV import ----

  openImport(event?: Event): void {
    this.imp = this.blankImport();
    this.csvColumns.set([]);
    this.importMsg.set(null);
    this.amountMode = 'single';
    this.importing.set(true);
    this.openDialog(event);
  }
  closeImport(): void {
    if (this.busy()) return;
    this.importing.set(false);
    this.restoreFocus();
    // Drop the picked file so reopening the dialog doesn't re-import the last statement by accident,
    // and the password with it — it has no reason to outlive the dialog.
    this.xlsxFile.set(null);
    this.pdfFile.set(null);
    this.pdfPreview.set(null);
    this.pdfPassword = '';
    this.csvColumns.set([]);
    this.imp = this.blankImport();
  }

  onImportFile(e: Event): void {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    this.importMsg.set(null);
    this.formError.set(null);
    this.csvColumns.set([]);
    this.xlsxFile.set(null);
    this.pdfFile.set(null);
    this.pdfPreview.set(null);
    this.pdfPassword = '';

    if (file.name.toLowerCase().endsWith('.xlsx')) {
      // Workbooks go to the server untouched; no browser-side parser to add.
      this.imp = { ...this.blankImport(), csvText: '' };
      this.xlsxFile.set(file);
      return;
    }

    if (file.name.toLowerCase().endsWith('.pdf')) {
      // A PDF may be encrypted and has no header row, so nothing can be mapped until the server has
      // read it. The user enters the password (if any) and asks for the preview.
      this.imp = { ...this.blankImport(), csvText: '' };
      this.pdfFile.set(file);
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result ?? '');
      this.imp = { ...this.blankImport(), csvText: text };
      this.detectColumns(text);
    };
    reader.readAsText(file);
  }

  /** Asks the server to read the PDF, then drives the column picker from the table it found. */
  readPdf(): void {
    const file = this.pdfFile();
    if (!file) return;

    this.busy.set(true);
    this.importMsg.set(null);
    this.formError.set(null);
    this.api.previewPdf(file, this.pdfPassword || null).subscribe({
      next: preview => {
        this.busy.set(false);
        this.pdfPreview.set(preview);
        // Label each column with a sample value so the numbers mean something while mapping.
        const sample = preview.rows.find(r => r.some(c => c.trim().length > 0)) ?? [];
        this.csvColumns.set(Array.from({ length: preview.columns }, (_, i) => ({
          index: i,
          label: `${i}: ${(sample[i] ?? '').trim() || '(' + this.t('admin.finance.blank') + ')'}`,
        })));
        if (preview.columns >= 3) {
          this.imp.dateColumn = 0;
          this.imp.descriptionColumn = 1;
          this.imp.amountColumn = Math.min(2, preview.columns - 1);
        }
        // Statement PDFs repeat their headings on every page; the parser drops them as unparseable
        // rows anyway, so skipping only the first would just lose a transaction.
        this.imp.hasHeader = false;
      },
      error: (e: HttpErrorResponse) => {
        this.busy.set(false);
        this.pdfPreview.set(null);
        this.csvColumns.set([]);
        this.formError.set(e.error?.error ?? this.t('admin.finance.err.readPdf'));
      },
    });
  }

  private detectColumns(text: string): void {
    const firstLine = text.split(/\r?\n/).find(l => l.trim().length > 0) ?? '';
    const cells = this.splitCsvLine(firstLine);
    this.csvColumns.set(cells.map((c, i) => ({ index: i, label: `${i}: ${c.trim() || '(' + this.t('admin.finance.blank') + ')'}` })));
    if (cells.length >= 2) { this.imp.dateColumn = 0; this.imp.descriptionColumn = 1; this.imp.amountColumn = Math.min(2, cells.length - 1); }
  }

  private splitCsvLine(line: string): string[] {
    const out: string[] = []; let cur = ''; let q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"') q = true;
      else if (c === ',') { out.push(cur); cur = ''; }
      else cur += c;
    }
    out.push(cur);
    return out;
  }

  submitImport(): void {
    const req: ImportTransactionsRequest = {
      ...this.imp,
      amountColumn: this.amountMode === 'single' ? this.imp.amountColumn : null,
      debitColumn: this.amountMode === 'split' ? this.imp.debitColumn : null,
      creditColumn: this.amountMode === 'split' ? this.imp.creditColumn : null,
      dateFormat: this.imp.dateFormat || null,
      account: this.imp.account || null,
      category: this.imp.category || null,
    };

    const workbook = this.xlsxFile();
    const pdf = this.pdfFile();
    this.formError.set(null);
    this.importMsg.set(null);
    this.busy.set(true);
    const request = pdf
      ? this.api.importPdf(pdf, this.pdfPassword || null, req)
      : workbook
        ? this.api.importWorkbook(workbook, req)
        : this.api.importTransactions(req);

    request.subscribe({
      next: r => {
        this.busy.set(false);
        this.importMsg.set(this.t('admin.finance.importResult', { imported: this.fmt.number(r.imported), skipped: this.fmt.number(r.skipped) }));
        this.txSkip.set(0);
        this.loadTransactions();
      },
      error: (e: HttpErrorResponse) => {
        this.busy.set(false);
        // The server explains what it could not read (wrong password, scanned pages); pass that on.
        this.formError.set(e.error?.error ?? this.t('admin.finance.err.import'));
      },
    });
  }

  /** `key` names a full sentence (admin.finance.fail.*). */
  private fail(key: string): void { this.errorMessage.set(this.t(key)); }

  private num(v: any): number { return Number(v) || 0; }
  private optNum(v: any): number | null { return v === '' || v === null || v === undefined ? null : Number(v); }
  private optStr(v: any): string | null { return v ? v : null; }

  private buildBody(kind: Tab): any | null {
    const m = this.model;
    switch (kind) {
      case 'members':
        if (!m.name?.trim()) return null;
        return { name: m.name.trim(), relation: this.optStr(m.relation), dateOfBirth: this.optStr(m.dateOfBirth), isEarning: !!m.isEarning };
      case 'income':
        if (!m.label?.trim()) return null;
        return { label: m.label.trim(), type: m.type, frequency: m.frequency, amount: this.num(m.amount), memberId: this.optStr(m.memberId), isActive: m.isActive ?? true };
      case 'expenses':
        if (!m.label?.trim()) return null;
        return { label: m.label.trim(), category: m.category, frequency: m.frequency, amount: this.num(m.amount), isEssential: !!m.isEssential, memberId: this.optStr(m.memberId) };
      case 'investments':
        if (!m.name?.trim()) return null;
        return { name: m.name.trim(), assetClass: m.assetClass, kind: m.kind, accountType: m.accountType, investedAmount: this.num(m.investedAmount), currentValue: this.num(m.currentValue), expectedReturnPct: this.optNum(m.expectedReturnPct), sipMonthly: this.optNum(m.sipMonthly), memberId: this.optStr(m.memberId) };
      case 'liabilities':
        if (!m.name?.trim()) return null;
        return { name: m.name.trim(), type: m.type, outstanding: this.num(m.outstanding), interestRatePct: this.num(m.interestRatePct), emiMonthly: this.optNum(m.emiMonthly), memberId: this.optStr(m.memberId) };
      case 'goals':
        if (!m.name?.trim() || !m.targetDate) return null;
        return { name: m.name.trim(), targetAmount: this.num(m.targetAmount), currentSavings: this.num(m.currentSavings), targetDate: m.targetDate, priority: m.priority };
      case 'transactions':
        if (!m.description?.trim() || !m.date) return null;
        return { date: m.date, description: m.description.trim(), amount: this.num(m.amount), direction: m.direction, category: this.optStr(m.category), account: this.optStr(m.account), memberId: this.optStr(m.memberId) };
      default: return null;
    }
  }

  private dispatch(kind: Tab, id: string | undefined, body: any): Observable<any> {
    switch (kind) {
      case 'members': return id ? this.api.updateMember(id, body) : this.api.createMember(body);
      case 'income': return id ? this.api.updateIncome(id, body) : this.api.createIncome(body);
      case 'expenses': return id ? this.api.updateExpense(id, body) : this.api.createExpense(body);
      case 'investments': return id ? this.api.updateInvestment(id, body) : this.api.createInvestment(body);
      case 'liabilities': return id ? this.api.updateLiability(id, body) : this.api.createLiability(body);
      case 'goals': return id ? this.api.updateGoal(id, body) : this.api.createGoal(body);
      case 'transactions': return id ? this.api.updateTransaction(id, body) : this.api.createTransaction(body);
      default: throw new Error('unknown');
    }
  }

  private dispatchDelete(kind: Tab, id: string): Observable<void> {
    switch (kind) {
      case 'members': return this.api.deleteMember(id);
      case 'income': return this.api.deleteIncome(id);
      case 'expenses': return this.api.deleteExpense(id);
      case 'investments': return this.api.deleteInvestment(id);
      case 'liabilities': return this.api.deleteLiability(id);
      case 'goals': return this.api.deleteGoal(id);
      case 'transactions': return this.api.deleteTransaction(id);
      default: throw new Error('unknown');
    }
  }

  private today(): string { return new Date().toISOString().slice(0, 10); }

  private blank(): any {
    switch (this.tab()) {
      case 'members': return { name: '', relation: '', dateOfBirth: '', isEarning: true };
      case 'income': return { label: '', type: 'Salary', frequency: 'Monthly', amount: 0, memberId: null, isActive: true };
      case 'expenses': return { label: '', category: 'Housing', frequency: 'Monthly', amount: 0, isEssential: true, memberId: null };
      case 'investments': return { name: '', assetClass: 'Equity', kind: 'MutualFund', accountType: 'Taxable', investedAmount: 0, currentValue: 0, expectedReturnPct: '', sipMonthly: '', memberId: null };
      case 'liabilities': return { name: '', type: 'Home', outstanding: 0, interestRatePct: 0, emiMonthly: '', memberId: null };
      case 'goals': return { name: '', targetAmount: 0, currentSavings: 0, targetDate: '', priority: 'Medium' };
      case 'transactions': return { date: this.today(), description: '', amount: 0, direction: 'Debit', category: '', account: '', memberId: null };
      default: return {};
    }
  }

  private blankImport(): ImportTransactionsRequest {
    return { csvText: '', dateColumn: 0, descriptionColumn: 1, amountColumn: 2, debitColumn: null, creditColumn: null, dateFormat: '', hasHeader: true, account: '', category: '' };
  }
}
