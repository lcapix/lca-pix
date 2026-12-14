import { describe, expect, it } from 'vitest';
import { perUnit } from '@/lib/workspace/per-unit';

describe('what an answer is per', () => {
  it("the case's own unit first, then the functional unit, then unit", () => {
    expect(perUnit({ reference_flow_unit: 'bracket', project_functional_unit: '1 painted steel bracket' })).toBe('bracket');
    expect(perUnit({ reference_flow_unit: null, project_functional_unit: '1 enclosure' })).toBe('enclosure');
    expect(perUnit({ reference_flow_unit: '', project_functional_unit: '2 mugs' })).toBe('2 mugs');
    expect(perUnit({ reference_flow_unit: null, project_functional_unit: null })).toBe('unit');
    expect(perUnit({ reference_flow_unit: null, project_functional_unit: '1 enclosure' }, '1 bike frame')).toBe('bike frame');
  });
});
