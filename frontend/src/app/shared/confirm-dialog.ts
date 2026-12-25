import { Component, Injectable, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule } from '@angular/material/dialog';
import { firstValueFrom } from 'rxjs';
import { ratingCountToConfirm } from '../core/api/api-client';

interface ConfirmData {
  title: string;
  message: string;
  action: string;
}

@Component({
  selector: 'app-confirm-dialog',
  imports: [MatDialogModule, MatButtonModule],
  template: `
    <h2 mat-dialog-title>{{ data.title }}</h2>
    <mat-dialog-content>{{ data.message }}</mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" [mat-dialog-close]="false" data-testid="confirm-cancel">Cancel</button>
      <button mat-flat-button type="button" [mat-dialog-close]="true" data-testid="confirm-ok">{{ data.action }}</button>
    </mat-dialog-actions>
  `,
})
class ConfirmDialog {
  protected readonly data = inject<ConfirmData>(MAT_DIALOG_DATA);
}

@Injectable({ providedIn: 'root' })
export class Confirm {
  private readonly dialog = inject(MatDialog);

  async ask(title: string, message: string, action: string): Promise<boolean> {
    const ref = this.dialog.open<ConfirmDialog, ConfirmData, boolean>(ConfirmDialog, { data: { title, message, action } });
    return (await firstValueFrom(ref.afterClosed())) === true;
  }

  /**
   * Deletes a location or spot after asking. When it has ratings the server refuses until told to go ahead, so the
   * person is asked again with the number of ratings that would be deleted. True when it was deleted.
   */
  async deletePlace(name: string, remove: (confirm: boolean) => Promise<void>): Promise<boolean> {
    if (!(await this.ask(`Delete ${name}?`, 'This cannot be undone.', 'Delete'))) return false;
    try {
      await remove(false);
      return true;
    } catch (err: unknown) {
      const count = ratingCountToConfirm(err);
      if (count === undefined) throw err;
      const ratings = count === 1 ? '1 rating' : `${count} ratings`;
      if (!(await this.ask(`Delete ${name} and ${ratings}?`, `${ratings} logged there will also be deleted.`, `Delete ${ratings} too`))) return false;
      await remove(true);
      return true;
    }
  }
}
