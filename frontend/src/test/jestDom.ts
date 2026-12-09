// jest-dom's matchers (toBeInTheDocument, toHaveAttribute, ...). Loaded only
// for the tests that use them (vitest.config.ts, the `dom` project): the
// import pulls in aria-query and friends, about 18% of a plain .ts test
// file's time when every file paid for it.
import '@testing-library/jest-dom/vitest'
