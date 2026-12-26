import { Component, Injectable, computed, inject, input, signal } from '@angular/core';
import type { ListedRating } from '../core/api/api-client';

const STORAGE_KEY = 'surftracker.hiddenPeople';
/** Stands for the person themself, whose own ratings carry no name. */
const YOU = 'you';
const idOf = (rating: ListedRating): string => rating.by?.id ?? YOU;

function readHidden(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(stored) ? stored.filter((id) => typeof id === 'string') : [];
  } catch {
    return []; // Not something this app wrote, so everyone is shown.
  }
}

/** Whether a list has anyone else's ratings. Without them there are no names to show and nobody to hide. */
export const isShared = (ratings: readonly ListedRating[]): boolean => ratings.some((r) => r.by);

/** Whose ratings are hidden, on every page and remembered on this device. */
@Injectable({ providedIn: 'root' })
export class HiddenPeople {
  private readonly hidden = signal<readonly string[]>(readHidden());

  isHidden(id: string): boolean {
    return this.hidden().includes(id);
  }

  toggle(id: string): void {
    this.hidden.update((ids) => (ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id]));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(this.hidden()));
  }

  /** The ratings to show. The person's own always are when there is nobody else's, as there is then no button for them. */
  shown(ratings: readonly ListedRating[]): ListedRating[] {
    return isShared(ratings) ? ratings.filter((r) => !this.isHidden(idOf(r))) : [...ratings];
  }
}

/** A button for each person with ratings in a list. Tapping one hides or shows theirs. Nothing when there is only the person. */
@Component({
  selector: 'app-people-filter',
  template: `
    @if (people().length > 0) {
      <div class="people" role="group" aria-label="Whose ratings to show">
        @for (person of people(); track person.id) {
          <button type="button" [attr.aria-pressed]="!hidden.isHidden(person.id)" data-testid="person" (click)="hidden.toggle(person.id)">{{ person.name }}</button>
        }
      </div>
    }
  `,
  styles: `
    .people {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin: 0 0 12px;
    }
    button {
      min-width: 48px;
      min-height: 48px;
      max-width: 100%;
      padding: 0 16px;
      overflow-wrap: anywhere;
      border: 1px solid var(--mat-sys-outline);
      border-radius: 24px;
      background: none;
      color: var(--mat-sys-on-surface-variant);
      font: inherit;
      text-decoration: line-through;
      cursor: pointer;
    }
    button[aria-pressed='true'] {
      border-color: var(--mat-sys-secondary-container);
      background: var(--mat-sys-secondary-container);
      color: var(--mat-sys-on-secondary-container);
      text-decoration: none;
    }
    button:focus-visible {
      outline: 3px solid var(--mat-sys-primary);
    }
  `,
})
export class PeopleFilter {
  /** All of them, before any are hidden. */
  readonly ratings = input.required<readonly ListedRating[]>();
  protected readonly hidden = inject(HiddenPeople);

  protected readonly people = computed(() => {
    if (!isShared(this.ratings())) return [];
    const others = new Map(this.ratings().flatMap(({ by }) => (by ? [[by.id, by] as const] : [])));
    return [{ id: YOU, name: 'You' }, ...[...others.values()].sort((a, b) => a.name.localeCompare(b.name))];
  });
}
