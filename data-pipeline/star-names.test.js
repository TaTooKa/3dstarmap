import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { expandBayerDesignation } from './star-names.js';

describe('expandBayerDesignation', () => {
  it('expands Greek-letter and constellation abbreviations', () => {
    assert.equal(expandBayerDesignation('Bet Hyi'), 'Beta Hydri');
    assert.equal(expandBayerDesignation('16Psi Cap'), '16 Psi Capricorni');
    assert.equal(expandBayerDesignation('54Chi1Ori'), '54 Chi1 Orionis');
  });

  it('expands Flamsteed constellation abbreviations', () => {
    assert.equal(expandBayerDesignation('61    Cyg'), '61 Cygni');
    assert.equal(expandBayerDesignation('25 UMa'), '25 Ursae Majoris');
  });

  it('preserves names that do not match a known designation', () => {
    assert.equal(expandBayerDesignation("Barnard's Star"), "Barnard's Star");
    assert.equal(expandBayerDesignation('96 G. Psc'), '96 G. Psc');
  });
});
