let owner: number | undefined;

/** Who the bot answers: set by the entry from the settings or the pairing; undefined unbinds (tests). */
export function setOwnerId(id: number | undefined): void {
  owner = id;
}

export function ownerIsSet(): boolean {
  return owner !== undefined;
}

export function ownerId(): number {
  if (owner === undefined) throw new Error("The owner is not set");
  return owner;
}
