resource "aws_sns_topic" "alerts" {
  name = "${local.name}-alerts"
}

resource "aws_sns_topic_subscription" "alerts" {
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = var.alert_email
}

locals {
  balancer = { LoadBalancer = aws_lb.main.arn_suffix }
  web      = merge(local.balancer, { TargetGroup = aws_lb_target_group.web.arn_suffix })
  database = { DBInstanceIdentifier = aws_db_instance.main.identifier }

  # What to do for each one is in docs/runbooks/incident.md, under the same name.
  alarms = {
    site-errors = {
      space = "AWS/ApplicationELB", metric = "HTTPCode_Target_5XX_Count", by = local.balancer
      stat  = "Sum", above = 10, missing = "notBreaching"
    }
    site-slow = {
      space = "AWS/ApplicationELB", metric = "TargetResponseTime", by = local.balancer
      stat  = "p95", above = 1, missing = "notBreaching"
    }
    site-down = {
      space = "AWS/ApplicationELB", metric = "UnHealthyHostCount", by = local.web
      stat  = "Maximum", above = 0, missing = "breaching"
    }
    database-busy = {
      space = "AWS/RDS", metric = "CPUUtilization", by = local.database
      stat  = "Average", above = 80, missing = "breaching"
    }
    database-connections = {
      space = "AWS/RDS", metric = "DatabaseConnections", by = local.database
      stat  = "Maximum", above = 150, missing = "breaching"
    }
  }
}

resource "aws_cloudwatch_metric_alarm" "high" {
  for_each            = local.alarms
  alarm_name          = "${local.name}-${each.key}"
  namespace           = each.value.space
  metric_name         = each.value.metric
  dimensions          = each.value.by
  statistic           = startswith(each.value.stat, "p") ? null : each.value.stat
  extended_statistic  = startswith(each.value.stat, "p") ? each.value.stat : null
  comparison_operator = "GreaterThanThreshold"
  threshold           = each.value.above
  period              = 60
  evaluation_periods  = 5
  datapoints_to_alarm = 3
  treat_missing_data  = each.value.missing
  alarm_actions       = [aws_sns_topic.alerts.arn]
  ok_actions          = [aws_sns_topic.alerts.arn]
}

resource "aws_cloudwatch_metric_alarm" "database_space" {
  alarm_name          = "${local.name}-database-space"
  namespace           = "AWS/RDS"
  metric_name         = "FreeStorageSpace"
  dimensions          = local.database
  statistic           = "Minimum"
  comparison_operator = "LessThanThreshold"
  threshold           = 5 * 1024 * 1024 * 1024
  period              = 300
  evaluation_periods  = 2
  treat_missing_data  = "breaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
}
