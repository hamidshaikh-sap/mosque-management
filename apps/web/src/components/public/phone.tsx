export const PhoneLink = ({ number }: { number: string }) => (
  <a href={`tel:${number.replace(/[^\d+]/g, '')}`} className="clock text-2xl font-semibold">
    {number}
  </a>
);
