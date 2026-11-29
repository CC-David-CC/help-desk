import { describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import { ticketLocationOptions } from '../src/views/options.js';

describe('ticket locations', () => {
  it('offers archived locations only when already assigned to this ticket', () => {
    app.replica = { cfg: { groups: [{ id: 'tokyo', name: 'Tokyo', archived: true }, { id: 'la', name: 'Los Angeles' }] } };
    expect(ticketLocationOptions().map((option) => option.value)).toEqual([null, 'la']);
    expect(ticketLocationOptions('tokyo').map((option) => option.value)).toEqual([null, 'tokyo', 'la']);
  });
});
