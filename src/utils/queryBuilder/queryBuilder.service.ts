import { NotFoundException } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/browser.ts';

export interface ModelDelegate<T> {
  findFirst(args?: any): Promise<T | null>;
  findMany(args?: any): Promise<T[]>;
  count(args?: any): Promise<number>;
}
export type LogicalOperator = 'AND' | 'OR';
export class QueryBuilder<T, W extends object = object> {
  private filters: W[] = [];
  private order?: object;
  private selection?: object;
  private page = 1;
  private limit = 10;

  constructor(private readonly model: ModelDelegate<T>) {}

  where(filter: W): this {
    this.filters.push(filter);
    return this;
  }

  orderBy(order: object): this {
    this.order = order;
    return this;
  }

  include(include: object): this {
    this.selection = include;
    return this;
  }

  paginate(page = 1, limit = 10): this {
    this.page = Math.max(page, 1);
    this.limit = Math.min(Math.max(limit, 1), 100);
    return this;
  }
 private buildWhere(operator: LogicalOperator): object {
    return this.filters.length ? { [operator]: this.filters } : {};
  }
  async findOne(
    operator: LogicalOperator = 'AND',
    notFoundMessage = 'Record not found',
  ): Promise<T> {
    if (!this.filters.length) throw new Error("Requires filter")
    const record = await this.model.findFirst({
      where: this.buildWhere(operator),
      orderBy: this.order,
      include: this.selection,
    });
    if (!record) throw new NotFoundException(notFoundMessage);
    return record;
  }

  findMany(operator: LogicalOperator = 'AND'): Promise<T[]> {
    return this.model.findMany({
      where: this.buildWhere(operator),
      orderBy: this.order,
      include: this.selection,
    });
  }

  async findAll(Operator:LogicalOperator="AND") {
    const where = this.buildWhere(Operator)
    const [data, total] = await Promise.all([
      this.model.findMany({
        where,
        orderBy: this.order,
        include: this.selection,
        skip: (this.page - 1) * this.limit,
        take: this.limit,
      }),
      this.model.count({ where }),
    ]);

    return {
      data,
      meta: { page: this.page, limit: this.limit, total, totalPages: Math.ceil(total / this.limit) },
    };
  }
}

//todo: make a resuable message as a parameter