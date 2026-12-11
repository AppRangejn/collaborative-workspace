import { Injectable } from '@nestjs/common';

/**
 * Permission resolution for a document: workspace role combined with
 * per-document shares and public links. Strongly consistent (reads Postgres).
 */
@Injectable()
export class DocumentAccessService {}
