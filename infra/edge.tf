resource "aws_acm_certificate" "site" {
  domain_name               = var.public_host
  subject_alternative_names = [var.staff_host]
  validation_method         = "DNS"
  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_lb" "main" {
  name                       = local.name
  load_balancer_type         = "application"
  subnets                    = aws_subnet.public[*].id
  security_groups            = [aws_security_group.tier["balancer"].id]
  drop_invalid_header_fields = true
  enable_deletion_protection = true
  # The web server keeps idle connections for 75 seconds, so this side always closes first.
  idle_timeout = 60
}

resource "aws_lb_target_group" "web" {
  name                 = "${local.name}-web"
  vpc_id               = aws_vpc.main.id
  target_type          = "ip"
  protocol             = "HTTP"
  port                 = 3000
  deregistration_delay = 30
  health_check {
    path     = "/"
    interval = 10
    timeout  = 5
    # The check does not know the site's name, and a working web server refuses unknown names.
    matcher             = "421"
    healthy_threshold   = 2
    unhealthy_threshold = 2
  }
}

resource "aws_lb_listener" "http" {
  load_balancer_arn = aws_lb.main.arn
  protocol          = "HTTP"
  port              = 80
  default_action {
    type = "redirect"
    redirect {
      protocol    = "HTTPS"
      port        = "443"
      status_code = "HTTP_301"
    }
  }
}

resource "aws_lb_listener" "https" {
  load_balancer_arn = aws_lb.main.arn
  protocol          = "HTTPS"
  port              = 443
  certificate_arn   = aws_acm_certificate.site.arn
  ssl_policy        = var.tls_policy
  default_action {
    type = "fixed-response"
    fixed_response {
      content_type = "text/plain"
      message_body = "This address is not served here."
      status_code  = "421"
    }
  }
}

resource "aws_lb_listener_rule" "sites" {
  listener_arn = aws_lb_listener.https.arn
  priority     = 10
  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.web.arn
  }
  condition {
    host_header {
      values = [var.public_host, var.staff_host]
    }
  }
}
