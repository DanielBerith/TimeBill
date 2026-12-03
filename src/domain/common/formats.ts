const numberFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

export const Formats = {
  number(value: number): string {
    return numberFormat.format(value);
  },
};
