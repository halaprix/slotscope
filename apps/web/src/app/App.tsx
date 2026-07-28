import { EXECUTION_ENVIRONMENT } from '@slotscope/domain';

export function App() {
  return (
    <main>
      <h1>SlotScope</h1>
      <p>
        solc {EXECUTION_ENVIRONMENT.solcLongVersion} · {EXECUTION_ENVIRONMENT.evmVersion} ·
        optimizer off · via-IR off · one file (Main.sol)
      </p>
    </main>
  );
}
