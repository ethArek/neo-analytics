import { classifyTransaction, ClassifiedType } from '../src/classifier/classifier';
import type { NeoTransaction } from '../src/neo-client/neo-client.interface';

describe('classifier', () => {
  const oracleContract = '0x017520f068fd602082fe5572596185e62a4ad991';
  const oracleFeedContract = '0x03013f49c42a14546c8bbe58f9d434c3517fccab';

  it('classifies transactions with multiple token transfers using the transfer rules', () => {
    const tx: NeoTransaction = {
      txid: '1',
      timestamp: new Date().toISOString(),
      invocation: { contract: '0xanycontract', method: 'swap' },
      transfers: [
        { from: 'a', to: 'b', asset: 'NEO', amount: '1' },
        { from: 'b', to: 'a', asset: 'GAS', amount: '10' },
      ],
      raw: {},
    };

    const result = classifyTransaction(tx);
    expect(result.type).toBe(ClassifiedType.NORMAL_TRANSFER);
  });

  it.each([
    ['OracleRequested', oracleContract],
    ['OracleFulfilled', oracleContract],
    ['FeedUpdated', oracleFeedContract],
  ])('classifies oracle when oracle notification is present (%s)', (eventName, contract) => {
    const tx: NeoTransaction = {
      txid: `oracle-notification-${eventName}`,
      timestamp: new Date().toISOString(),
      transfers: [],
      raw: {
        applicationLog: {
          notifications: [
            {
              event_name: eventName,
              contract,
            },
          ],
        },
      },
    };

    const result = classifyTransaction(tx);
    expect(result.type).toBe(ClassifiedType.ORACLE);
    expect(result.reason).toContain('oracle transaction');
  });

  it('classifies non-native token transfers as transfer', () => {
    const tx: NeoTransaction = {
      txid: 'token-transfer',
      timestamp: new Date().toISOString(),
      transfers: [{ from: 'a', to: 'b', asset: '0xtoken', amount: '100' }],
      raw: {},
    };

    const result = classifyTransaction(tx);
    expect(result.type).toBe(ClassifiedType.NORMAL_TRANSFER);
  });

  it('classifies gas claim based on transaction data (no from address)', () => {
    const tx: NeoTransaction = {
      txid: '2',
      timestamp: new Date().toISOString(),
      transfers: [{ from: undefined, to: 'user123', asset: 'GAS', amount: '5.5' }],
      raw: {},
    };

    const result = classifyTransaction(tx);
    expect(result.type).toBe(ClassifiedType.GAS_CLAIM);
    expect(result.reason).toContain('GAS claim');
  });

  it('excludes self-transfer from totals', () => {
    const tx: NeoTransaction = {
      txid: '3',
      timestamp: new Date().toISOString(),
      transfers: [{ from: 'same', to: 'same', asset: 'NEO', amount: '2' }],
      raw: {},
    };

    const result = classifyTransaction(tx);
    expect(result.type).toBe(ClassifiedType.IGNORED);
  });

  it('classifies gas claim with empty string as from address', () => {
    const tx: NeoTransaction = {
      txid: '6',
      timestamp: new Date().toISOString(),
      transfers: [{ from: '', to: 'user456', asset: 'GAS', amount: '2.5' }],
      raw: {},
    };

    const result = classifyTransaction(tx);
    expect(result.type).toBe(ClassifiedType.GAS_CLAIM);
  });

  it('does not classify normal GAS transfer as gas claim', () => {
    const tx: NeoTransaction = {
      txid: '7',
      timestamp: new Date().toISOString(),
      transfers: [{ from: 'userA', to: 'userB', asset: 'GAS', amount: '3' }],
      raw: {},
    };

    const result = classifyTransaction(tx);
    expect(result.type).toBe(ClassifiedType.NORMAL_TRANSFER);
  });

  it('gives oracle precedence over gas claim and transfer', () => {
    const tx: NeoTransaction = {
      txid: 'oracle-overrides-gas-claim',
      timestamp: new Date().toISOString(),
      transfers: [{ from: undefined, to: 'oracle-user', asset: 'GAS', amount: '1' }],
      raw: {
        applicationLog: {
          notifications: [
            {
              event_name: 'OracleRequested',
              contract: oracleContract,
            },
          ],
        },
      },
    };

    const result = classifyTransaction(tx);
    expect(result.type).toBe(ClassifiedType.ORACLE);
  });
});
