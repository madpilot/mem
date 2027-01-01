/** Where a command writes. Standard output for results, standard error for everything else. */
export type Output = {
  line: (text: string) => void;
  error: (text: string) => void;
};
