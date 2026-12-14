import { Injectable } from '@nestjs/common';
import { ApiError } from '../../common/errors/api-error.js';
import { CatalogService } from '../catalog/catalog.service.js';
import type { WorkflowDefinition } from '@app/engine';
import {
  createDefinitionValidator,
  type DefinitionCheck,
} from './workflow-validator.js';
import {
  type LastRun,
  type StoredWorkflow,
  type WorkflowTrigger,
  WorkflowsRepository,
} from './workflows.repository.js';
import type { CreateWorkflowInput } from './dto/create-workflow.dto.js';
import type { ReplaceWorkflowInput } from './dto/replace-workflow.dto.js';
import type { UpdateWorkflowInput } from './dto/update-workflow.dto.js';

/** `GET /workflows/{id}`, and the body of every route that returns one workflow. */
export interface WorkflowDetail {
  id: string;
  name: string;
  enabled: boolean;
  version: number;
  definition: WorkflowDefinition;
  blockedBy: string[];
  createdAt: Date;
  updatedAt: Date;
}

/** One entry of `GET /workflows`. */
export interface WorkflowSummary {
  id: string;
  name: string;
  enabled: boolean;
  trigger: { service: string; action: string };
  services: string[];
  blockedBy: string[];
  lastRun: LastRun | null;
  createdAt: Date;
  updatedAt: Date;
}

/** What Postgres accepts as a `uuid`: anything else can't be a workflow id. */
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

@Injectable()
export class WorkflowsService {
  private readonly check: (input: unknown) => DefinitionCheck;
  /** Services that need a connection before a workflow can use them. */
  private readonly needsConnection: (serviceId: string) => boolean;

  constructor(
    private readonly workflows: WorkflowsRepository,
    catalog: CatalogService,
  ) {
    const { services } = catalog.getCatalog();
    this.check = createDefinitionValidator(catalog.getCatalog());
    const authByService = new Map(services.map((s) => [s.id, s.auth.type]));
    this.needsConnection = (id) => authByService.get(id) !== 'none';
  }

  async list(userId: string): Promise<WorkflowSummary[]> {
    const [stored, usable] = await Promise.all([
      this.workflows.list(userId),
      this.workflows.usableServices(userId),
    ]);
    const lastRuns = await this.workflows.lastRuns(stored.map((w) => w.id));
    return stored.map((workflow) => {
      const trigger = triggerOf(workflow.definition);
      return {
        id: workflow.id,
        name: workflow.name,
        enabled: workflow.enabled,
        trigger: { service: trigger.serviceId, action: trigger.actionId },
        services: servicesOf(workflow.definition),
        blockedBy: this.blockedBy(workflow.definition, usable),
        lastRun: lastRuns.get(workflow.id) ?? null,
        createdAt: workflow.createdAt,
        updatedAt: workflow.updatedAt,
      };
    });
  }

  async get(userId: string, id: string): Promise<WorkflowDetail> {
    return this.detail(userId, await this.findOrFail(userId, id));
  }

  /** Throws `422 workflow_invalid` with one entry per problem. */
  validate(definition: unknown): WorkflowDefinition {
    const result = this.check(definition);
    if (!result.valid) {
      throw new ApiError(422, 'workflow_invalid', 'Workflow is not valid', {
        errors: result.errors,
      });
    }
    return result.definition;
  }

  async create(
    userId: string,
    input: CreateWorkflowInput,
  ): Promise<WorkflowDetail> {
    const definition = this.validate(input.definition);
    let created: StoredWorkflow;
    try {
      created = await this.workflows.create(userId, {
        name: input.name,
        definition,
        trigger: triggerOf(definition),
      });
    } catch (error) {
      if (isForeignKeyViolation(error)) throw ApiError.unauthenticated();
      throw error;
    }
    return this.detail(userId, created);
  }

  async replace(
    userId: string,
    id: string,
    input: ReplaceWorkflowInput,
  ): Promise<WorkflowDetail> {
    if (!UUID.test(id)) throw ApiError.notFound();
    const definition = this.validate(input.definition);
    const result = await this.workflows.replace(userId, id, {
      version: input.version,
      name: input.name,
      definition,
      trigger: triggerOf(definition),
    });
    switch (result.status) {
      case 'not_found':
        throw ApiError.notFound();
      case 'version_conflict':
        throw new ApiError(
          409,
          'version_conflict',
          'Workflow changed since it was loaded',
          { version: result.version },
        );
      case 'saved':
        return this.detail(userId, result.workflow);
    }
  }

  async update(
    userId: string,
    id: string,
    input: UpdateWorkflowInput,
  ): Promise<WorkflowDetail> {
    const current = await this.findOrFail(userId, id);
    if (input.enabled === true) {
      const usable = await this.workflows.usableServices(userId);
      const blockedBy = this.blockedBy(current.definition, usable);
      if (blockedBy.length > 0) {
        throw new ApiError(
          409,
          'connection_required',
          'Some services of the workflow are not connected',
          { services: blockedBy },
        );
      }
    }
    if (input.name === undefined && input.enabled === undefined) {
      return this.detail(userId, current);
    }
    const updated = await this.workflows.update(userId, id, input);
    if (!updated) throw ApiError.notFound();
    return this.detail(userId, updated);
  }

  async delete(userId: string, id: string): Promise<void> {
    if (!UUID.test(id) || !(await this.workflows.delete(userId, id))) {
      throw ApiError.notFound();
    }
  }

  private async findOrFail(
    userId: string,
    id: string,
  ): Promise<StoredWorkflow> {
    const workflow = UUID.test(id)
      ? await this.workflows.find(userId, id)
      : undefined;
    if (!workflow) throw ApiError.notFound();
    return workflow;
  }

  private async detail(
    userId: string,
    workflow: StoredWorkflow,
  ): Promise<WorkflowDetail> {
    const usable = await this.workflows.usableServices(userId);
    return {
      id: workflow.id,
      name: workflow.name,
      enabled: workflow.enabled,
      version: workflow.version,
      definition: workflow.definition,
      blockedBy: this.blockedBy(workflow.definition, usable),
      createdAt: workflow.createdAt,
      updatedAt: workflow.updatedAt,
    };
  }

  /** Services the workflow uses that it can't use right now. */
  private blockedBy(
    definition: WorkflowDefinition,
    usable: Set<string>,
  ): string[] {
    return servicesOf(definition).filter(
      (service) => this.needsConnection(service) && !usable.has(service),
    );
  }
}

/** A saved definition has exactly one trigger node. */
function triggerOf(definition: WorkflowDefinition): WorkflowTrigger {
  const trigger = definition.nodes.find((node) => node.type === 'trigger');
  if (!trigger) throw new Error('A saved workflow has no trigger');
  return {
    serviceId: trigger.service,
    actionId: trigger.action,
    params: trigger.params,
  };
}

/** Every service the workflow uses, in the order of its nodes. */
function servicesOf(definition: WorkflowDefinition): string[] {
  const services = definition.nodes.flatMap((node) =>
    node.type === 'condition' ? [] : [node.service],
  );
  return [...new Set(services)];
}

function isForeignKeyViolation(error: unknown): boolean {
  for (let e: unknown = error; typeof e === 'object' && e !== null;) {
    if ((e as { code?: unknown }).code === '23503') return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}
