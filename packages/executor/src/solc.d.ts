declare module 'solc' {
  interface Solc {
    version(): string;
    compile(inputJson: string): string;
  }
  const solc: Solc;
  export default solc;
}
