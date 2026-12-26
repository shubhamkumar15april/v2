/** What to tell the desk after booking a member into a class. */
export function bookingAnswer(className: string, status: string, waitlistPosition?: number | null): string {
  if (status !== "waitlisted") return `Seat booked in ${className}.`;
  return `${className} is full: the member is ${waitlistPosition ? `#${waitlistPosition} ` : ""}on the waitlist.`;
}
