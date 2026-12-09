import { Injectable, CanActivate, ExecutionContext  } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../decorators/Roles.decorator.ts';
@Injectable()
export class AuthorizationGuard implements CanActivate {
    constructor(private readonly reflector: Reflector) {}
    canActivate(context: ExecutionContext): boolean {
        const req = context.switchToHttp().getRequest();
        const role = req.user?.role;

        // get the roles that are assigned to the route handler 
        const requiredRoles = this.reflector.getAllAndOverride<string[]>(ROLES_KEY , [
            context.getHandler(),
            context.getClass(),
        ])
        if (!requiredRoles) {
            return true;
        }
        return requiredRoles.some((r) => r === role);
    }
}