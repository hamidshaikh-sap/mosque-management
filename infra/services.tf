locals {
  origins = {
    PUBLIC_ORIGIN = "https://${var.public_host}"
    STAFF_ORIGIN  = "https://${var.staff_host}"
  }
  telemetry = { OTEL_EXPORTER_OTLP_ENDPOINT = var.telemetry_endpoint }
  health    = "fetch('http://127.0.0.1:%s').then(r=>process.exit(r.ok||r.status===421?0:1),()=>process.exit(1))"

  programs = {
    web = {
      cpu      = 512, memory = 1024, copies = 2, port = 3000, health = "3000/"
      settings = merge(local.origins, { API_INTERNAL_URL = "http://api.${local.name}.internal:4000" })
      secrets  = []
    }
    api = {
      cpu = 512, memory = 1024, copies = 2, port = 4000, health = "4000/healthz"
      settings = merge(local.origins, local.telemetry, {
        # Only addresses inside this network may say who the visitor is.
        TRUST_PROXY    = local.cidr
        OIDC_ISSUER    = var.identity.issuer
        OIDC_CLIENT_ID = var.identity.client_id
        OIDC_MFA_AMR   = var.identity.mfa_amr
        OIDC_MFA_ACR   = var.identity.mfa_acr
        }, var.push == null ? {} : {
        PUSH_PUBLIC_KEY = var.push.public_key
        }, var.payments == null ? {} : {
        PAYMENTS_MODE = var.payments.mode
      })
      secrets = concat(
        ["DATABASE_API_URL", "DATABASE_PUBLIC_URL", "OIDC_CLIENT_SECRET"],
        var.payments == null ? [] : ["PAYMENTS"],
      )
    }
    # Two workers are safe: each event is claimed once.
    worker = {
      cpu = 256, memory = 512, copies = 2, port = 4001, health = "4001/healthz"
      settings = merge(local.origins, local.telemetry, {
        MAIL_FROM = var.mail_from
        }, var.push == null ? {} : {
        PUSH_PUBLIC_KEY = var.push.public_key
        PUSH_CONTACT    = var.push.contact
        }, var.payments == null ? {} : {
        PAYMENTS_MODE = var.payments.mode
      })
      secrets = concat(
        ["DATABASE_WORKER_URL", "SMTP_URL"],
        var.push == null ? [] : ["PUSH_PRIVATE_KEY"],
        var.payments == null ? [] : ["PAYMENTS"],
      )
    }
    # Not a service. A person starts it for one command and it ends.
    migrate = {
      cpu      = 256, memory = 512, copies = 0, port = null, health = ""
      settings = {}
      secrets  = ["DATABASE_OWNER_URL"]
    }
    # The same image with the administrator's address: first set-up and restores.
    administer = {
      cpu      = 256, memory = 512, copies = 0, port = null, health = ""
      settings = {}
      secrets = [
        "DATABASE_ADMIN_URL", "DATABASE_OWNER_URL", "DATABASE_API_URL",
        "DATABASE_WORKER_URL", "DATABASE_PUBLIC_URL", "RESTORE_COPY_URL",
      ]
    }
  }
  services = { for name, p in local.programs : name => p if p.copies > 0 }
}

resource "aws_ecs_cluster" "main" {
  name = local.name
}

resource "aws_cloudwatch_log_group" "program" {
  for_each          = local.programs
  name              = "/${local.name}/${each.key}"
  retention_in_days = 30
}

data "aws_iam_policy_document" "tasks" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}

# Each program can fetch its own secrets and no others. The program itself gets no rights at all.
resource "aws_iam_role" "start" {
  for_each           = local.programs
  name               = "${local.name}-${each.key}-start"
  assume_role_policy = data.aws_iam_policy_document.tasks.json
}

resource "aws_iam_role_policy_attachment" "start" {
  for_each   = local.programs
  role       = aws_iam_role.start[each.key].name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

data "aws_iam_policy_document" "secrets" {
  for_each = { for name, p in local.programs : name => p.secrets if length(p.secrets) > 0 }
  statement {
    actions   = ["ssm:GetParameters"]
    resources = [for s in each.value : aws_ssm_parameter.setting[s].arn]
  }
}

resource "aws_iam_role_policy" "secrets" {
  for_each = data.aws_iam_policy_document.secrets
  name     = "own-secrets"
  role     = aws_iam_role.start[each.key].id
  policy   = each.value.json
}

resource "aws_ecs_task_definition" "program" {
  for_each                 = local.programs
  family                   = "${local.name}-${each.key}"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = each.value.cpu
  memory                   = each.value.memory
  execution_role_arn       = aws_iam_role.start[each.key].arn
  # Earlier versions stay, so that a rollback has something to go back to.
  skip_destroy = true

  container_definitions = jsonencode([merge({
    name                   = each.key
    image                  = each.key == "administer" ? var.images.migrate : var.images[each.key]
    essential              = true
    readonlyRootFilesystem = true
    linuxParameters        = { capabilities = { drop = ["ALL"] }, initProcessEnabled = true }
    environment            = [for k, v in each.value.settings : { name = k, value = v }]
    secrets                = [for s in each.value.secrets : { name = s, valueFrom = aws_ssm_parameter.setting[s].arn }]
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.program[each.key].name
        awslogs-region        = "eu-west-2"
        awslogs-stream-prefix = each.key
      }
    }
    }, { for key, value in {
      portMappings = [{ containerPort = each.value.port, protocol = "tcp" }]
      # The worker finishes the message it is sending before it stops.
      stopTimeout = 60
      healthCheck = {
        command     = ["CMD", "node", "-e", format(local.health, each.value.health)]
        interval    = 10
        timeout     = 5
        retries     = 3
        startPeriod = 30
      }
      # Programs without a port run one command and end.
  } : key => value if each.value.port != null })])
}

# The web servers find the API by name.
resource "aws_service_discovery_private_dns_namespace" "main" {
  name = "${local.name}.internal"
  vpc  = aws_vpc.main.id
}

resource "aws_service_discovery_service" "api" {
  name = "api"
  dns_config {
    namespace_id   = aws_service_discovery_private_dns_namespace.main.id
    routing_policy = "MULTIVALUE"
    dns_records {
      type = "A"
      ttl  = 5
    }
  }
}

resource "aws_ecs_service" "program" {
  for_each                      = local.services
  name                          = each.key
  cluster                       = aws_ecs_cluster.main.id
  task_definition               = aws_ecs_task_definition.program[each.key].arn
  launch_type                   = "FARGATE"
  desired_count                 = each.value.copies
  availability_zone_rebalancing = "ENABLED"

  # New copies must be healthy before old ones stop. A release that never gets healthy goes back.
  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  network_configuration {
    subnets         = aws_subnet.app[*].id
    security_groups = [aws_security_group.tier[each.key].id]
  }

  dynamic "load_balancer" {
    for_each = each.key == "web" ? [1] : []
    content {
      target_group_arn = aws_lb_target_group.web.arn
      container_name   = "web"
      container_port   = 3000
    }
  }

  dynamic "service_registries" {
    for_each = each.key == "api" ? [1] : []
    content {
      registry_arn = aws_service_discovery_service.api.arn
    }
  }

  depends_on = [aws_lb_listener_rule.sites]
}
