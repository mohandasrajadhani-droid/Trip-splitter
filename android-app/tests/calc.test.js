import test from 'node:test';
import assert from 'node:assert/strict';
import { evalAmount, isExpression, amountText } from '../src/core/calc.js';

test('calculator: basic sums and precedence', () => {
  assert.equal(evalAmount('120+350'), '470.00');
  assert.equal(evalAmount('1,500 × 3'), '4500.00');
  assert.equal(evalAmount('900÷4−25'), '200.00');
  assert.equal(evalAmount('2+3*4'), '14.00');
  assert.equal(evalAmount('-5+10'), '5.00');
  assert.equal(evalAmount('470+'), '470.00');
});

test('calculator: exact rounding per currency', () => {
  assert.equal(evalAmount('100/3'), '33.33');
  assert.equal(evalAmount('0.1+0.2'), '0.30');
  assert.equal(evalAmount('1000/3', 0), '333');
  assert.equal(evalAmount('10/4', 0), '3');
  assert.equal(evalAmount('1/8', 3), '0.125');
  assert.equal(evalAmount('-1/8', 2), '-0.13');
});

test('calculator: invalid input', () => {
  assert.equal(evalAmount('5/0'), null);
  assert.equal(evalAmount('5**2'), null);
  assert.equal(evalAmount('abc'), null);
  assert.equal(evalAmount(''), null);
  assert.equal(isExpression('470'), false);
  assert.equal(isExpression('-470'), false);
  assert.equal(isExpression('400+70'), true);
  assert.equal(amountText('400+70'), '470.00');
  assert.equal(amountText('470'), '470');
});
