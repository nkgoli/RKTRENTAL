/** What a repair's form can be told about one of its fields. */
export type RepairPart =
  | 'title'
  | 'description'
  | 'place'
  | 'priority'
  | 'status'
  | 'vendor'
  | 'bookedFor'
  | 'finishedOn'
  | 'tenantId'
  | 'reportedOn'
  | 'comment';

/** What somebody has to put right first, in words for them. */
export class MaintenanceError extends Error {
  constructor(
    message: string,
    /** Where it stands, if it is about one field. */
    readonly field?: RepairPart,
  ) {
    super(message);
    this.name = 'MaintenanceError';
  }
}
