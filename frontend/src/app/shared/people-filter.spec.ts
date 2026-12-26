import { TestBed } from '@angular/core/testing';
import { aRating } from '../testing/page';
import { HiddenPeople } from './people-filter';

const mine = aRating();
const sams = { ...aRating({ id: 'r2' }), by: { id: 'm2', name: 'Sam' } };

beforeEach(() => localStorage.clear());

describe('hiding people', () => {
  it('leaves out their ratings, and is remembered', () => {
    TestBed.inject(HiddenPeople).toggle('m2');
    TestBed.resetTestingModule();
    const hidden = TestBed.inject(HiddenPeople);
    expect(hidden.shown([mine, sams])).toEqual([mine]);
    hidden.toggle('m2');
    expect(hidden.shown([mine, sams])).toEqual([mine, sams]);
  });

  it("never hides a person's own ratings when there are no others, such as after leaving a crew", () => {
    const hidden = TestBed.inject(HiddenPeople);
    hidden.toggle('you');
    expect(hidden.shown([mine, sams])).toEqual([sams]);
    expect(hidden.shown([mine])).toEqual([mine]);
  });

  it('shows everyone when what was remembered cannot be read', () => {
    localStorage.setItem('surftracker.hiddenPeople', '{oops');
    expect(TestBed.inject(HiddenPeople).shown([mine, sams])).toHaveLength(2);
  });
});
