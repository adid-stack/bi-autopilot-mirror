// ── bot/templates.js — BI Report SQL Templates ────────────────────────────────
//
// Active templates: R2, R20, R7, R_ATTR, R_BITE_DUR, R_TH, R_UCE, R_DIST, R_ASSIGN, R_ASSIGN_STATUS, R_MANDATORY, R_YS_MGMT_HE
//
// ┌──────────────────────────────────────────────────────────────────────────┐
// │ HOW TO ADD A NEW TEMPLATE                                                │
// │  1. Add a function below: R_NEW: ({ param1, param2 }) => `...SQL...`    │
// │  2. Add to TEMPLATE_META below with keywords and required params        │
// │  3. Update the use_template tool description in bot/tools.js            │
// │  4. Deploy to Vercel                                                     │
// └──────────────────────────────────────────────────────────────────────────┘

const SQL = {

  // ── R2 — Active Users ─────────────────────────────────────────────────────
  R2: ({ org_id, start_date, end_date }) => `
WITH total_org_users AS (
  SELECT COUNT(DISTINCT uo.user_id) AS total_users
  FROM users_userorganization uo
  JOIN users_user u ON uo.user_id = u.id
  WHERE uo.organization_id = ${org_id}
    AND uo.active = TRUE
    AND u.is_staff = FALSE
    AND u.full_name NOT IN ('Bites User', 'Bites Admin')
),
active_in_range AS (
  SELECT COUNT(DISTINCT bsu.user_id) AS active_users
  FROM bites_biteshareuser bsu
  JOIN bites_biteshare bs ON bsu.bite_share_id = bs.id
  JOIN bites_bite b ON bs.bite_id = b.id
  WHERE b.organization_id = ${org_id}
    AND bsu.created_at >= '${start_date}'
    AND bsu.created_at < '${end_date}'
    AND bsu.user_id != 1
)
SELECT
  t.total_users,
  a.active_users,
  ROUND(a.active_users * 100.0 / NULLIF(t.total_users, 0), 1) AS pct_active
FROM total_org_users t, active_in_range a;`,

  // ── R20 — Playlist Completion Per User ────────────────────────────────────
  R20: ({ org_id, playlist_id, start_date, end_date }) => `
WITH
playlist_info AS (
  SELECT COUNT(DISTINCT bs.bite_id) AS total_bites
  FROM bites_biteshare bs
  WHERE bs.playlist_id = ${playlist_id}
),
assigned_users AS (
  SELECT DISTINCT f.user_id, u.full_name
  FROM bites_feed f
  JOIN users_user u ON f.user_id = u.id
  WHERE f.organization_id = ${org_id}
    AND f.playlist_id = ${playlist_id}
    AND f.user_id != 1
    AND u.is_staff = FALSE
    AND u.full_name NOT IN ('Bites User', 'Bites Admin')
),
user_views AS (
  SELECT
    bsu.user_id,
    COUNT(DISTINCT bs.bite_id) AS viewed_bites,
    MIN(bsu.created_at::date) AS first_view,
    MAX(bsu.created_at::date) AS last_view
  FROM bites_biteshareuser bsu
  JOIN bites_biteshare bs ON bsu.bite_share_id = bs.id
  WHERE bs.playlist_id = ${playlist_id}
    AND bsu.user_id != 1
    ${start_date ? `AND bsu.created_at >= '${start_date}'` : ''}
    ${end_date   ? `AND bsu.created_at < '${end_date}'`   : ''}
  GROUP BY bsu.user_id
)
SELECT
  a.full_name                                                               AS "Name",
  COALESCE(v.viewed_bites, 0) || '/' || pi.total_bites                    AS "Views",
  CASE
    WHEN COALESCE(v.viewed_bites, 0) = 0            THEN 'Not Started'
    WHEN v.viewed_bites >= pi.total_bites            THEN 'Completed'
    ELSE 'In Progress'
  END                                                                       AS "Status",
  ROUND(COALESCE(v.viewed_bites, 0) * 1.0 / NULLIF(pi.total_bites, 0), 3) AS "Completion",
  v.first_view                                                              AS "First View",
  v.last_view                                                               AS "Last View"
FROM assigned_users a
CROSS JOIN playlist_info pi
LEFT JOIN user_views v ON a.user_id = v.user_id
ORDER BY
  CASE
    WHEN COALESCE(v.viewed_bites, 0) = 0       THEN 3
    WHEN v.viewed_bites >= pi.total_bites       THEN 1
    ELSE 2
  END,
  a.full_name;`,

  // ── R7 — Bite Progress (Users Reaching Summary/Done) ──────────────────────
  R7: ({ org_id }) => `
SELECT
  bb.id   AS bite_id,
  bb.subject AS bite_subject,
  bbs.id  AS bite_share_id,
  COUNT(DISTINCT bbsu.user_id) AS users_reached_summary
FROM bites_bite bb
JOIN bites_biteshare bbs ON bb.id = bbs.bite_id
JOIN bites_biteshareuser bbsu ON bbs.id = bbsu.bite_share_id
WHERE bb.organization_id = ${org_id}
  AND NOT bb.deleted
  AND bbsu.bite_progress IN ('done', 'summary')
  AND bbsu.user_id != 1
GROUP BY bb.id, bb.subject, bbs.id
ORDER BY bb.id, bbs.id;`,

  // ── R_ATTR — Attribute Title & Value Lookup ───────────────────────────────
  R_ATTR: ({ org_id }) => `
SELECT
  at2.name                                                       AS "Attribute Name",
  COALESCE(STRING_AGG(av.name, ', ' ORDER BY av.name), '—')     AS "Attribute values"
FROM organizations_attributetitle at2
LEFT JOIN organizations_attributevalue av ON av.attribute_title_id = at2.id
WHERE at2.organization_id = ${org_id}
GROUP BY at2.id, at2.name, at2.attribute_index
ORDER BY at2.attribute_index;`,

  // ── R_BITE_DUR — Bite Duration Lookup ─────────────────────────────────────
  R_BITE_DUR: ({ org_id }) => `
SELECT DISTINCT
  bb.id                         AS bite_id,
  bb.subject                    AS bite_name,
  bsf.file_type,
  bsf.video_duration            AS duration_seconds,
  ROUND(bsf.video_duration / 60.0, 2) AS duration_minutes,
  CASE
    WHEN bsf.video_duration IS NOT NULL THEN 'actual'
    ELSE 'estimated'
  END                           AS duration_source
FROM bites_bite bb
JOIN bites_bitesection bsec
  ON bsec.bite_id = bb.id AND bsec.type = 'intro'
JOIN bites_bitesectionfile bsf
  ON bsf.task_id = bsec.task_id
JOIN bites_biteshare bs ON bs.bite_id = bb.id
JOIN bites_feed f       ON f.bite_share_id = bs.id
WHERE bb.organization_id = ${org_id}
  AND bb.deleted = FALSE
  AND bsec.task_id IS NOT NULL
ORDER BY bb.subject;`,

  // ── R_TH — Training Hours (two-pass) ─────────────────────────────────────
  R_TH_COVERAGE: ({ org_ids }) => `
SELECT
  bb.organization_id,
  bsf.file_type,
  COUNT(*) AS cnt,
  COUNT(bsf.video_duration) AS has_duration,
  ROUND(AVG(bsf.video_duration)::numeric, 1) AS avg_seconds
FROM bites_bite bb
JOIN bites_bitesection bsec
  ON bsec.bite_id = bb.id AND bsec.type = 'intro'
JOIN bites_bitesectionfile bsf
  ON bsf.task_id = bsec.task_id
WHERE bb.organization_id IN (${org_ids})
  AND bb.deleted = FALSE
  AND bsec.task_id IS NOT NULL
GROUP BY bb.organization_id, bsf.file_type
ORDER BY bb.organization_id, bsf.file_type;`,

  R_TH_MAIN: ({ org_ids, start_date, end_date, question_bonus_sec = 0 }) => `
WITH bite_duration AS (
  SELECT
    bb.id AS bite_id,
    bb.organization_id,
    SUM(bsf.video_duration) AS total_seconds
  FROM bites_bite bb
  JOIN bites_bitesection bsec
    ON bsec.bite_id = bb.id AND bsec.type = 'intro'
  JOIN bites_bitesectionfile bsf
    ON bsf.task_id = bsec.task_id
  WHERE bb.organization_id IN (${org_ids})
    AND bb.deleted = FALSE
    AND bsec.task_id IS NOT NULL
    AND bsf.file_type = 'video'
    AND bsf.video_duration > 0
    AND bsf.media_url != ''
  GROUP BY bb.id, bb.organization_id
),
bites_with_question AS (
  SELECT DISTINCT bite_id
  FROM bites_bitesection
  WHERE type = 'question'
),
org_avg_duration AS (
  SELECT organization_id, AVG(total_seconds) AS avg_seconds
  FROM bite_duration
  GROUP BY organization_id
),
user_views AS (
  SELECT
    bsu.user_id,
    bsu.bite_share_id,
    bs.bite_id,
    bb.organization_id
  FROM bites_biteshareuser bsu
  JOIN bites_biteshare bs ON bsu.bite_share_id = bs.id
  JOIN bites_bite bb ON bs.bite_id = bb.id
  JOIN bites_feed f ON f.user_id = bsu.user_id AND f.bite_share_id = bsu.bite_share_id
  JOIN users_user u ON bsu.user_id = u.id
  WHERE bb.organization_id IN (${org_ids})
    AND bsu.created_at >= '${start_date}'
    AND bsu.created_at < '${end_date}'
    AND bsu.user_id != 1
    AND u.is_staff = FALSE
    AND u.full_name NOT IN ('Bites User', 'Bites Admin')
)
SELECT
  uv.organization_id,
  COUNT(*) AS total_views,
  COUNT(DISTINCT uv.user_id) AS unique_users,
  COUNT(CASE WHEN bd.bite_id IS NOT NULL THEN 1 END) AS views_with_duration,
  COUNT(CASE WHEN bd.bite_id IS NULL     THEN 1 END) AS views_without_duration,
  ROUND(SUM(
    CASE WHEN bd.bite_id IS NOT NULL
    THEN bd.total_seconds + CASE WHEN bq.bite_id IS NOT NULL THEN ${question_bonus_sec} ELSE 0 END
    ELSE 0 END
  ) / 3600.0, 2) AS total_hours_tracked,
  ROUND(SUM(
    COALESCE(bd.total_seconds, oa.avg_seconds)
    + CASE WHEN bq.bite_id IS NOT NULL THEN ${question_bonus_sec} ELSE 0 END
  ) / 3600.0, 2) AS total_hours_estimated
FROM user_views uv
LEFT JOIN bite_duration bd   ON bd.bite_id = uv.bite_id AND bd.organization_id = uv.organization_id
LEFT JOIN bites_with_question bq ON bq.bite_id = uv.bite_id
LEFT JOIN org_avg_duration oa    ON oa.organization_id = uv.organization_id
GROUP BY uv.organization_id
ORDER BY uv.organization_id;`,

  // ── R_UCE — User Content Engagement (two-pass: dynamic attributes) ────────
  // PASS 1: discover all attribute columns for the org
  R_UCE_ATTRS: ({ org_id }) => `
SELECT at2.attribute_index, at2.name AS attribute_name
FROM organizations_attributetitle at2
WHERE at2.organization_id = ${org_id}
ORDER BY at2.attribute_index;`,

  // PASS 2: main engagement query (attrPivotLines + attrSelectLines injected by runTemplate)
  R_UCE_MAIN: ({ org_id, start_date, end_date, attrPivotLines, attrSelectLines }) => `
WITH
attrs AS (
  SELECT
    uo.user_id
${attrPivotLines}
  FROM users_userorganization                          uo
  JOIN organizations_userorganizationattributevalue    uoav ON uoav.user_organization_id = uo.id
  JOIN organizations_attributevalue                    av   ON av.id = uoav.attribute_value_id
  JOIN organizations_attributetitle                    at2  ON at2.id = av.attribute_title_id
  WHERE uo.organization_id = ${org_id}
  GROUP BY uo.user_id
),
active_users AS (
  SELECT u.id AS user_id, u.full_name
  FROM users_user             u
  JOIN users_userorganization uo ON uo.user_id = u.id
  WHERE uo.organization_id = ${org_id}
    AND uo.active      = TRUE
    AND u.is_staff     = FALSE
    AND u.id          != 1
    AND u.full_name NOT IN ('Bites Admin', 'Bites User')
),

-- ── Playlist engagement (from base tables) ─────────────────────────────────
playlist_engagement AS (
  SELECT
    bsu.user_id,
    bs.playlist_id                         AS content_id,
    p.subject                              AS content_name,
    CASE WHEN p.is_quiz THEN 'Playlist (Quiz)' ELSE 'Playlist' END AS content_type,
    (SELECT COUNT(DISTINCT bs2.id)
     FROM bites_biteshare bs2
     JOIN bites_bite b2 ON bs2.bite_id = b2.id
     WHERE bs2.playlist_id = bs.playlist_id
       AND NOT b2.deleted)                 AS total_in_playlist,
    COUNT(DISTINCT bs.bite_id)             AS viewed_count,
    COUNT(DISTINCT uc.question_id)         AS questions_answered,
    0                                      AS total_questions,
    MAX(bsu.created_at)::date              AS last_view_date
  FROM bites_biteshareuser        bsu
  JOIN bites_biteshare            bs  ON bs.id = bsu.bite_share_id
  JOIN bites_bite                 b   ON b.id  = bs.bite_id
  JOIN bites_playlist             p   ON p.id  = bs.playlist_id
  LEFT JOIN bites_userchoice      uc  ON uc.bite_share_user_id = bsu.id
  WHERE b.organization_id = ${org_id}
    AND bs.playlist_id IS NOT NULL
    AND bsu.user_id != 1
    AND bsu.created_at >= '${start_date}'
    AND bsu.created_at <  '${end_date}'
  GROUP BY bsu.user_id, bs.playlist_id, p.subject, p.is_quiz
),

-- ── Standalone bite engagement ─────────────────────────────────────────────
bite_engagement AS (
  SELECT
    bsu.user_id,
    b.id                                   AS content_id,
    b.subject                              AS content_name,
    'Bite'                                 AS content_type,
    1                                      AS total_in_playlist,
    1                                      AS viewed_count,
    COUNT(DISTINCT uc.question_id)         AS questions_answered,
    0                                      AS total_questions,
    MAX(bsu.created_at)::date              AS last_view_date
  FROM bites_biteshareuser        bsu
  JOIN bites_biteshare            bs  ON bs.id = bsu.bite_share_id
  JOIN bites_bite                 b   ON b.id  = bs.bite_id
  LEFT JOIN bites_userchoice      uc  ON uc.bite_share_user_id = bsu.id
  WHERE b.organization_id = ${org_id}
    AND bs.playlist_id IS NULL
    AND bsu.user_id != 1
    AND bsu.created_at >= '${start_date}'
    AND bsu.created_at <  '${end_date}'
  GROUP BY bsu.user_id, b.id, b.subject
),

all_engagement AS (
  SELECT * FROM playlist_engagement
  UNION ALL
  SELECT * FROM bite_engagement
)
SELECT
  au.full_name                                                    AS user_name,
  e.content_name,
  e.content_type,
  CASE
    WHEN e.content_type = 'Bite'
      THEN CASE WHEN e.viewed_count > 0 THEN 'YES' ELSE 'NO' END
    ELSE
      e.viewed_count::text || '/' || e.total_in_playlist::text
  END                                                             AS views,
  e.questions_answered::text || '/' || e.total_questions::text    AS answers,
  e.last_view_date
${attrSelectLines}
FROM active_users        au
JOIN all_engagement      e  ON e.user_id = au.user_id
LEFT JOIN attrs          a  ON a.user_id = au.user_id
ORDER BY au.full_name, e.content_type, e.content_name;`,

  // ── R_DIST — Distribution Recipients (BigQuery) ───────────────────────────
  R_DIST: ({ org_id, content_id, content_type, start_date, end_date }) => {
    const contentFilter = content_type === 'playlist'
      ? `AND dd.playlist_id = ${content_id}`
      : `AND dd.bites_id    = ${content_id}`;

    return `
WITH
best_msg AS (
  SELECT
    dd.notificationmessage_id,
    dd.selected_users,
    dd.message_channel,
    dd.created_at
  FROM \`bites-new-api-ga4-report.bites_data.distribution_dashboard\` dd
  WHERE dd.organization_id = ${org_id}
    ${contentFilter}
    AND DATE(dd.created_at, 'Asia/Jerusalem') BETWEEN '${start_date}' AND '${end_date}'
  ORDER BY dd.selected_users DESC, dd.created_at DESC
  LIMIT 1
),
recipients AS (
  SELECT
    nmu.userorganization_id,
    uuo.user_id,
    uu.full_name,
    uu.phone,
    uuo.employee_id,
    bm.message_channel,
    bm.selected_users,
    bm.created_at AS dist_sent_at
  FROM best_msg bm
  JOIN \`bites-new-api-ga4-report.bites.notifications_notificationmessage_users\` nmu
    ON nmu.notificationmessage_id = bm.notificationmessage_id
  JOIN \`bites-new-api-ga4-report.bites.users_userorganization\` uuo
    ON uuo.id = nmu.userorganization_id
  JOIN \`bites-new-api-ga4-report.bites.users_user\` uu
    ON uu.id = uuo.user_id
  WHERE uuo.organization_id = ${org_id}
    AND uuo.active = TRUE
    AND uu.id != 1
    AND uu.full_name NOT IN ('Bites User', 'Bites Admin')
),
events_last AS (
  SELECT
    user_id,
    ARRAY_AGG(
      STRUCT(event_status, error_code, created_at)
      ORDER BY created_at DESC
      LIMIT 1
    )[OFFSET(0)] AS last_event
  FROM \`bites-new-api-ga4-report.bites_data.distribution-service-events-all\`
  WHERE DATE(created_at, 'Asia/Jerusalem') BETWEEN '${start_date}' AND '${end_date}'
  GROUP BY user_id
)
SELECT
  r.user_id,
  r.full_name,
  r.phone,
  r.employee_id,
  r.message_channel,
  r.dist_sent_at                                                               AS distribution_sent_at,
  COALESCE(e.last_event.event_status, 'no_event')                             AS last_delivery_status,
  FORMAT_TIMESTAMP('%Y-%m-%d %H:%M', e.last_event.created_at, 'Asia/Jerusalem') AS last_event_time,
  e.last_event.error_code
FROM recipients r
LEFT JOIN events_last e ON r.user_id = e.user_id
ORDER BY r.full_name;`;
  },

  // ── R_ASSIGN — Assignments Export (By User) ─────────────────────────────────
  R_ASSIGN: ({ org_id }) => `
SELECT
    u.full_name                                                           AS "Employee",
    u.email                                                               AS "Email",
    fb.subject                                                            AS "Content Name",
    'Bite'                                                                AS "Content Type",
    CASE WHEN fb.assignment_due_date IS NOT NULL THEN 'Yes' ELSE 'No' END AS "Is Mandatory",
    fb.assignment_due_date                                                AS "Due Date"
FROM user_feed_bites_mv fb
JOIN users_user u ON u.id = fb.user_id
WHERE fb.organization_id = ${org_id}
  AND fb.is_assigned = TRUE
  AND fb.user_id != 1
  AND u.is_staff = FALSE
  AND u.full_name NOT IN ('Bites User', 'Bites Admin')

UNION ALL

SELECT
    u.full_name                                                           AS "Employee",
    u.email                                                               AS "Email",
    fp.subject                                                            AS "Content Name",
    CASE WHEN COALESCE(p.is_quiz, FALSE) THEN 'Quiz' ELSE 'Playlist' END AS "Content Type",
    CASE WHEN fp.assignment_due_date IS NOT NULL THEN 'Yes' ELSE 'No' END AS "Is Mandatory",
    fp.assignment_due_date                                                AS "Due Date"
FROM user_feed_playlists_mv fp
JOIN users_user u ON u.id = fp.user_id
JOIN bites_playlist p ON p.id = fp.playlist_id
WHERE fp.organization_id = ${org_id}
  AND fp.is_assigned = TRUE
  AND fp.user_id != 1
  AND u.is_staff = FALSE
  AND u.full_name NOT IN ('Bites User', 'Bites Admin')

ORDER BY "Employee", "Content Name";`,

  // ── R_ASSIGN_STATUS_ATTRS — Pass 1: discover attribute columns for the org ─────
  R_ASSIGN_STATUS_ATTRS: ({ org_id }) => `
SELECT at2.attribute_index, at2.name AS attribute_name
FROM organizations_attributetitle at2
WHERE at2.organization_id = ${org_id}
ORDER BY at2.attribute_index;`,

  // ── R_ASSIGN_STATUS — Mandatory/Assignment Status (two-pass, Postgres) ──────
  // PASS 2: main assignment status query (attrPivotLines + attrSelectLines injected)
  R_ASSIGN_STATUS_MAIN: ({
    org_id,
    mandatory_only,
    start_date,
    end_date,
    attrPivotLines,
    attrSelectLines
  }) => `
WITH
attrs AS (
  SELECT
    uo.user_id
${attrPivotLines}
  FROM users_userorganization                          uo
  JOIN organizations_userorganizationattributevalue    uoav ON uoav.user_organization_id = uo.id
  JOIN organizations_attributevalue                    av   ON av.id = uoav.attribute_value_id
  JOIN organizations_attributetitle                    at2  ON at2.id = av.attribute_title_id
  WHERE uo.organization_id = ${org_id}
  GROUP BY uo.user_id
),
playlist_total AS (
  SELECT
    bs.playlist_id,
    COUNT(DISTINCT bs.id) AS total_bites
  FROM bites_biteshare bs
  JOIN bites_bite b ON b.id = bs.bite_id
  WHERE b.organization_id = ${org_id}
    AND b.deleted = FALSE
  GROUP BY bs.playlist_id
),
assignment_base AS (
  SELECT
    ca.id              AS assignment_id,
    ca.user_id,
    ca.organization_id,
    ca.bite_id,
    ca.playlist_id,
    ca.due_date,
    ca.assignment_date,
    COALESCE(b.subject, p.subject)  AS content_name,
    CASE
      WHEN ca.playlist_id IS NOT NULL AND p.is_quiz = TRUE THEN 'Quiz'
      WHEN ca.playlist_id IS NOT NULL                      THEN 'Playlist'
      ELSE 'Bite'
    END                             AS content_type,
    CASE WHEN ca.due_date IS NOT NULL THEN 'Yes' ELSE 'No' END AS mandatory,
    p.is_quiz,
    COALESCE(pt.total_bites, 1)     AS total_bites_in_content
  FROM bites_contentassignment ca
  LEFT JOIN bites_bite     b  ON ca.bite_id     = b.id
  LEFT JOIN bites_playlist p  ON ca.playlist_id = p.id
  LEFT JOIN playlist_total pt ON pt.playlist_id = ca.playlist_id
  WHERE ca.organization_id = ${org_id}
    ${mandatory_only ? 'AND ca.due_date IS NOT NULL' : ''}
    ${start_date ? `AND ca.assignment_date >= '${start_date}'` : ''}
    ${end_date   ? `AND ca.assignment_date < '${end_date}'`   : ''}
),
user_playlist_progress AS (
  SELECT
    bsu.user_id,
    bs.playlist_id,
    COUNT(DISTINCT bs.bite_id)  AS viewed_bites
  FROM bites_biteshareuser bsu
  JOIN bites_biteshare     bs  ON bs.id = bsu.bite_share_id
  WHERE bs.playlist_id IN (SELECT DISTINCT playlist_id FROM assignment_base WHERE playlist_id IS NOT NULL)
    AND bsu.user_id != 1
  GROUP BY bsu.user_id, bs.playlist_id
),
user_bite_progress AS (
  SELECT
    bsu.user_id,
    bs.bite_id,
    MAX(bsu.bite_progress) AS bite_progress
  FROM bites_biteshareuser bsu
  JOIN bites_biteshare     bs  ON bs.id = bsu.bite_share_id
  WHERE bs.playlist_id IS NULL
    AND bs.bite_id IN (SELECT DISTINCT bite_id FROM assignment_base WHERE bite_id IS NOT NULL)
    AND bsu.user_id != 1
  GROUP BY bsu.user_id, bs.bite_id
),
quiz_scores AS (
  SELECT
    bsu.user_id,
    bs.playlist_id,
    COUNT(DISTINCT CASE WHEN ch.is_correct THEN uc.question_id END) AS correct_answers,
    COUNT(DISTINCT uc.question_id)                                    AS answered_questions
  FROM bites_biteshareuser  bsu
  JOIN bites_biteshare       bs  ON bs.id  = bsu.bite_share_id
  JOIN bites_userchoice      uc  ON uc.bite_share_user_id = bsu.id
  JOIN bites_choice          ch  ON ch.id  = uc.choice_id
  WHERE bs.playlist_id IN (
    SELECT DISTINCT playlist_id FROM assignment_base WHERE is_quiz = TRUE AND playlist_id IS NOT NULL
  )
    AND bsu.user_id != 1
  GROUP BY bsu.user_id, bs.playlist_id
)
SELECT
  u.full_name                                                                        AS user_name,
  uo.employee_id,
${attrSelectLines}
  ab.content_name,
  ab.content_type,
  ab.mandatory,
  ab.due_date,
  CASE
    WHEN ab.content_type = 'Bite'
      THEN CASE WHEN ubp.bite_progress IS NOT NULL THEN 'Yes' ELSE 'No' END
    ELSE
      CASE WHEN upp.viewed_bites IS NOT NULL AND upp.viewed_bites > 0 THEN 'Yes' ELSE 'No' END
  END                                                                                AS started,
  CASE
    WHEN ab.content_type = 'Bite'
      THEN CASE WHEN ubp.bite_progress IS NOT NULL THEN '1/1' ELSE '0/1' END
    ELSE
      COALESCE(upp.viewed_bites, 0)::text || '/' || ab.total_bites_in_content::text
  END                                                                                AS progress,
  CASE
    WHEN ab.is_quiz = TRUE
      THEN CASE
        WHEN qs.answered_questions > 0
          THEN ROUND(qs.correct_answers * 100.0 / qs.answered_questions, 1)::text || '%'
        ELSE '0%'
      END
    ELSE NULL
  END                                                                                AS success_pct,
  CASE
    WHEN ab.content_type = 'Bite'
      THEN CASE WHEN ubp.bite_progress = 'done' THEN 'Completed' ELSE 'Not Completed' END
    ELSE
      CASE
        WHEN COALESCE(upp.viewed_bites, 0) >= ab.total_bites_in_content THEN 'Completed'
        ELSE 'Not Completed'
      END
  END                                                                                AS status
FROM assignment_base           ab
JOIN users_userorganization    uo  ON uo.user_id = ab.user_id
                                   AND uo.organization_id = ${org_id}
                                   AND uo.active = TRUE
JOIN users_user                u   ON u.id = ab.user_id
                                   AND u.id != 1
                                   AND u.is_staff = FALSE
                                   AND u.full_name NOT IN ('Bites User', 'Bites Admin')
LEFT JOIN user_playlist_progress upp ON upp.user_id    = ab.user_id
                                     AND upp.playlist_id = ab.playlist_id
LEFT JOIN user_bite_progress     ubp ON ubp.user_id    = ab.user_id
                                     AND ubp.bite_id   = ab.bite_id
LEFT JOIN quiz_scores            qs  ON qs.user_id     = ab.user_id
                                     AND qs.playlist_id = ab.playlist_id
LEFT JOIN attrs                  a   ON a.user_id      = ab.user_id
ORDER BY u.full_name, ab.content_name;`,

  // ── R_MANDATORY_ATTRS — Pass 1: discover attribute columns for the org ──────
  R_MANDATORY_ATTRS: ({ org_id }) => `
SELECT at2.attribute_index, at2.name AS attribute_name
FROM organizations_attributetitle at2
WHERE at2.organization_id = ${org_id}
ORDER BY at2.attribute_index;`,

  // ── R_MANDATORY — Mandatory Content Completion (two-pass, Postgres) ────────
  // Uses user_feed_playlists_mv as source of truth for mandatory assignments
  // (works for both manual assignments AND auto-assignment configs).
  // Pass 2: main query with dynamic attribute columns injected.
  R_MANDATORY_MAIN: ({
    org_id,
    attrPivotLines,
    attrSelectLines
  }) => `
WITH
attrs AS (
  SELECT
    uo.user_id
${attrPivotLines}
  FROM users_userorganization                          uo
  JOIN organizations_userorganizationattributevalue    uoav ON uoav.user_organization_id = uo.id
  JOIN organizations_attributevalue                    av   ON av.id = uoav.attribute_value_id
  JOIN organizations_attributetitle                    at2  ON at2.id = av.attribute_title_id
  WHERE uo.organization_id = ${org_id}
  GROUP BY uo.user_id
),
mandatory_playlists AS (
  SELECT DISTINCT playlist_id, subject AS playlist_name
  FROM user_feed_playlists_mv
  WHERE organization_id = ${org_id}
    AND is_assigned = TRUE
    AND assignment_due_date IS NOT NULL
),
playlist_bites AS (
  SELECT bs.playlist_id, bs.id AS biteshare_id
  FROM bites_biteshare bs
  JOIN bites_bite b ON b.id = bs.bite_id
  JOIN mandatory_playlists mp ON mp.playlist_id = bs.playlist_id
  WHERE b.deleted = FALSE
),
playlist_totals AS (
  SELECT playlist_id, COUNT(*) AS total_bites
  FROM playlist_bites GROUP BY 1
),
user_assignments AS (
  SELECT DISTINCT user_id, playlist_id
  FROM user_feed_playlists_mv
  WHERE organization_id = ${org_id}
    AND is_assigned = TRUE
    AND assignment_due_date IS NOT NULL
),
user_playlist_progress AS (
  SELECT
    ua.user_id, ua.playlist_id,
    COUNT(DISTINCT CASE WHEN bsu.id IS NOT NULL THEN pb.biteshare_id END) AS viewed_bites
  FROM user_assignments ua
  JOIN playlist_bites pb ON pb.playlist_id = ua.playlist_id
  LEFT JOIN bites_biteshareuser bsu
    ON bsu.bite_share_id = pb.biteshare_id AND bsu.user_id = ua.user_id
  GROUP BY 1, 2
)
SELECT
  u.full_name                                                                        AS user_name,
  uo.employee_id,
${attrSelectLines}
  mp.playlist_name,
  COALESCE(upp.viewed_bites, 0)::text || '/' || pt.total_bites::text                AS progress,
  CASE WHEN COALESCE(upp.viewed_bites, 0) > 0 THEN 'Yes' ELSE 'No' END             AS started,
  CASE WHEN COALESCE(upp.viewed_bites, 0) >= pt.total_bites THEN 'Completed' ELSE 'Not Completed' END AS status
FROM user_playlist_progress upp
JOIN users_userorganization uo ON uo.user_id = upp.user_id
                               AND uo.organization_id = ${org_id}
                               AND uo.active = TRUE
JOIN users_user             u  ON u.id = upp.user_id
                               AND u.id != 1
                               AND u.is_staff = FALSE
                               AND u.full_name NOT IN ('Bites User', 'Bites Admin')
JOIN mandatory_playlists    mp ON mp.playlist_id = upp.playlist_id
JOIN playlist_totals        pt ON pt.playlist_id = upp.playlist_id
LEFT JOIN attrs             a  ON a.user_id = upp.user_id
ORDER BY u.full_name, mp.playlist_name;`,

  // ── R_YS_MGMT_HE — YS Management Hospitality Experience (BigQuery, org 25232) ─
  // Hardcoded for Yarzin Sella. Attribute IDs: 372996 = Client Name, 372995 = Site Name.
  // Playlist ID 36407 = Hospitality Experience.
  // Returns per-site rows with started_pct and completion_pct — Excel builder pivots by Client + Region.
  R_YS_MGMT_HE: () => `
WITH employees AS (
  SELECT
    uo.user_id,
    MAX(CASE WHEN uoav.attribute_title_id = 372996 THEN av.name END) AS client_name,
    MAX(CASE WHEN uoav.attribute_title_id = 372995 THEN av.name END) AS site_name
  FROM \`bites-new-api-ga4-report.bites.users_userorganization\` uo
  JOIN \`bites-new-api-ga4-report.bites.users_user\` u ON u.id = uo.user_id
  JOIN \`bites-new-api-ga4-report.bites.organizations_userorganizationattributevalue\` uoav
    ON uoav.user_organization_id = uo.id
    AND uoav.attribute_title_id IN (372995, 372996)
  JOIN \`bites-new-api-ga4-report.bites.organizations_attributevalue\` av
    ON av.id = uoav.attribute_value_id
  WHERE uo.organization_id = 25232
    AND uo.active = TRUE AND uo.user_id != 1
    AND u.is_staff = FALSE
    AND u.full_name NOT IN ('Bites User', 'Bites Admin')
  GROUP BY uo.user_id
  HAVING
    MAX(CASE WHEN uoav.attribute_title_id = 372995 THEN av.name END) IS NOT NULL
    AND MAX(CASE WHEN uoav.attribute_title_id = 372995 THEN av.name END) != 'blank'
    AND MAX(CASE WHEN uoav.attribute_title_id = 372996 THEN av.name END) IS NOT NULL
    AND MAX(CASE WHEN uoav.attribute_title_id = 372996 THEN av.name END) != 'blank'
),
assigned AS (
  SELECT fp.user_id, fp.is_completed
  FROM \`bites-new-api-ga4-report.bites.user_feed_playlists_mv\` fp
  WHERE fp.organization_id = 25232
    AND fp.playlist_id = 36407
    AND fp.is_assigned = TRUE
    AND fp.playlist_deleted = FALSE
),
started AS (
  SELECT DISTINCT bsu.user_id
  FROM \`bites-new-api-ga4-report.bites.bites_biteshareuser\` bsu
  JOIN \`bites-new-api-ga4-report.bites.bites_biteshare\` bs ON bsu.bite_share_id = bs.id
  WHERE bs.playlist_id = 36407
    AND bsu.user_id IN (SELECT user_id FROM assigned)
    AND bsu.user_id != 1
)
SELECT
  e.client_name,
  e.site_name,
  COUNT(DISTINCT e.user_id) AS total_employees,
  COUNT(DISTINCT s.user_id) AS started_users,
  COUNT(DISTINCT CASE WHEN a.is_completed = TRUE THEN e.user_id END) AS completed_users,
  ROUND(COUNT(DISTINCT s.user_id) * 100.0
    / NULLIF(COUNT(DISTINCT e.user_id), 0)) AS started_pct,
  ROUND(COUNT(DISTINCT CASE WHEN a.is_completed = TRUE THEN e.user_id END) * 100.0
    / NULLIF(COUNT(DISTINCT e.user_id), 0)) AS completion_pct
FROM employees e
JOIN assigned a ON a.user_id = e.user_id
LEFT JOIN started s ON s.user_id = e.user_id
GROUP BY e.client_name, e.site_name
ORDER BY e.client_name, e.site_name`,

};

// ── Template Orchestrator ─────────────────────────────────────────────────────

export async function runTemplate(templateId, params, runSqlFn) {
  // ── R_TH — two-pass: coverage + main ───────────────────────────────────────
  if (templateId === 'R_TH') {
    const coverage  = await runSqlFn(SQL.R_TH_COVERAGE(params));
    const sql       = SQL.R_TH_MAIN(params);
    const rows      = await runSqlFn(sql);
    return { rows, row_count: rows.length, sql, coverage };
  }

  // ── R_UCE — two-pass: attribute discovery + dynamic main query ─────────────
  if (templateId === 'R_UCE') {
    const attrRows = await runSqlFn(SQL.R_UCE_ATTRS(params));

    let attrPivotLines = '';
    let attrSelectLines = '';
    const attrNames = [];

    if (attrRows && attrRows.length > 0) {
      attrPivotLines = attrRows
        .map(a => `    , MAX(CASE WHEN at2.attribute_index = ${a.attribute_index} THEN av.name END) AS "${a.attribute_name}"`)
        .join('\n');
      attrSelectLines = attrRows
        .map(a => `  , a."${a.attribute_name}"`)
        .join('\n');
      attrRows.forEach(a => attrNames.push(a.attribute_name));
    }

    const sql = SQL.R_UCE_MAIN({ ...params, attrPivotLines, attrSelectLines });
    const rows = await runSqlFn(sql);

    // Drop placeholder attribute columns: name like "dataX" (legacy unnamed
    // slots) AND every value null/empty. Report them so the bot can mention
    // the omission to the user.
    const droppedAttrs = [];
    for (const name of attrNames) {
      if (!/^data\d+$/i.test(name)) continue;
      const allEmpty = rows.every(r => r[name] === null || r[name] === undefined || String(r[name]).trim() === '');
      if (allEmpty) {
        droppedAttrs.push(name);
        for (const r of rows) delete r[name];
      }
    }
    const keptAttrNames = attrNames.filter(n => !droppedAttrs.includes(n));

    return { rows, row_count: rows.length, sql, attrNames: keptAttrNames, dropped_empty_attributes: droppedAttrs };
  }

  // ── R_MANDATORY — two-pass: attribute discovery + MV-based mandatory report ──
  if (templateId === 'R_MANDATORY') {
    const attrRows = await runSqlFn(SQL.R_MANDATORY_ATTRS(params));

    let attrPivotLines  = '';
    let attrSelectLines = '';
    const attrNames     = [];

    if (attrRows && attrRows.length > 0) {
      attrPivotLines = attrRows
        .map(a => `    , MAX(CASE WHEN at2.attribute_index = ${a.attribute_index} THEN av.name END) AS "${a.attribute_name}"`)
        .join('\n');
      attrSelectLines = attrRows
        .map(a => `  a."${a.attribute_name}",`)
        .join('\n');
      attrRows.forEach(a => attrNames.push(a.attribute_name));
    }

    const sql  = SQL.R_MANDATORY_MAIN({ ...params, attrPivotLines, attrSelectLines });
    const rows = await runSqlFn(sql);
    return { rows, row_count: rows.length, sql, attrNames };
  }

  // ── R_ASSIGN_STATUS — two-pass: attribute discovery + dynamic main query ────
  if (templateId === 'R_ASSIGN_STATUS') {
    const attrRows = await runSqlFn(SQL.R_ASSIGN_STATUS_ATTRS(params));

    let attrPivotLines  = '';
    let attrSelectLines = '';
    const attrNames     = [];

    if (attrRows && attrRows.length > 0) {
      attrPivotLines = attrRows
        .map(a => `    , MAX(CASE WHEN at2.attribute_index = ${a.attribute_index} THEN av.name END) AS "${a.attribute_name}"`)
        .join('\n');
      attrSelectLines = attrRows
        .map(a => `  a."${a.attribute_name}",`)
        .join('\n');
      attrRows.forEach(a => attrNames.push(a.attribute_name));
    }

    const sql  = SQL.R_ASSIGN_STATUS_MAIN({ ...params, attrPivotLines, attrSelectLines });
    const rows = await runSqlFn(sql);
    return { rows, row_count: rows.length, sql, attrNames };
  }

  // ── All other templates — single SQL ───────────────────────────────────────
  const sqlFn = SQL[templateId];
  if (!sqlFn) return { error: `Unknown template: ${templateId}. Available: ${Object.keys(SQL).join(', ')}` };

  const sql  = sqlFn(params);
  const rows = await runSqlFn(sql);
  return { rows, row_count: rows.length, sql };
}

// ── Named export for BigQuery templates (avoids exporting the full SQL object) ─
export function buildDistSql(params) { return SQL.R_DIST(params); }
export function buildYsMgmtHeSql() { return SQL.R_YS_MGMT_HE(); }

// ── Template Metadata (used in system prompt routing table) ──────────────────

export const TEMPLATE_META = {
  R2:        { name: 'Active Users',                    track: 'A', required: ['org_id','start_date','end_date'],
               keywords: 'active users, engagement rate, % active, who was active, activation, how many active',
               example: '@BI Agent how many active users in org 19516 in May 2026' },
  R20:       { name: 'Playlist Completion Per User',    track: 'A', required: ['org_id','playlist_id'],
               keywords: 'playlist completion, completion per user, who completed, who watched, assigned vs watched, watch status, not started, full roster, mandatory, assignment',
               example: '@BI Agent who completed playlist 36694 for org 15738' },
  R7:        { name: 'Bite Progress',                   track: 'A', required: ['org_id'],
               keywords: 'bite progress, summary cards, done status, per-bite completion, bite-level stats, users reaching summary',
               example: '@BI Agent bite progress per bite for org 19516' },
  R_ATTR:    { name: 'Attribute Lookup',                track: 'A', required: ['org_id'],
               keywords: 'attributes, attribute IDs, attribute titles, data slots, data attributes, attribute values, what attributes does org have',
               example: '@BI Agent list attributes for org 25232' },
  R_BITE_DUR: { name: 'Bite Duration Lookup',           track: 'A', required: ['org_id'],
                keywords: 'bite duration, video length, content length, how long are bites, duration in minutes, bite lengths',
                example: '@BI Agent bite durations for org 19516' },
  R_YS_MGMT_HE: { name: 'YS Management Hospitality Experience', track: 'A', required: [],
               keywords: 'hospitality experience, management hospitality, YS management report, site comparison, Yarzin Sella management, HE report, hospitality completion, management HE',
               example: '@BI Agent run the YS management hospitality experience report' },
  R_TH:      { name: 'Training Hours',                  track: 'A', required: ['org_ids','start_date','end_date'],
               keywords: 'training hours, total hours, compliance hours, learning time, watch time, שעות הכשרה, hours report',
               example: '@BI Agent training hours for orgs 19516, 25268 from 1/1/2026 to 20/5/2026' },
  R_UCE:     { name: 'User Content Engagement',         track: 'A', required: ['org_id', 'start_date', 'end_date'],
               keywords: 'user analysis, user analysis report, user content engagement, engagement report, export user data, user analysis with attributes, full user report, monthly user report',
               example: '@BI Agent user content engagement report for org 19516 in May 2026' },
  R_DIST:    { name: 'Distribution Recipients',         track: 'A', required: ['org_id', 'content_id', 'content_type', 'start_date', 'end_date'],
               keywords: 'distribution recipients, who received, who was sent, received bite, received playlist, delivery status, whatsapp distribution, sms distribution, sent to, הפצה, מי קיבל, רשימת מקבלים, נשלח ל, סטטוס משלוח, delivered, undelivered, no_event, distribution list, received content',
               example: '@BI Agent who received playlist 36694 for org 15738 in May 2026' },
  R_ASSIGN:  { name: 'Assignments Export',               track: 'A', required: ['org_id'],
               keywords: 'assignments, assignment export, assigned content, who is assigned, mandatory content, assignment report, assigned list, what is assigned, due dates, הקצאות, תכנים מוקצים, חובה, assignment due date',
               example: '@BI Agent assignments export for org 25232' },
  R_ASSIGN_STATUS: { name: 'Mandatory/Assignment Status', track: 'A', required: ['org_id'],
               keywords: 'mandatory report, assignment status, assigned training status, mandatory training, assignment progress, דוח חובה, סטטוס משימות',
               example: '@BI Agent assignment status for org 25232' },
  R_MANDATORY:     { name: 'Mandatory Content Completion (MV)', track: 'A', required: ['org_id'],
               keywords: 'mandatory completion, mandatory content, completion for mandatory, all mandatory, housekeeping report, mandatory playlist progress, assigned completion, content completion report, mandatory training completion',
               example: '@BI Agent mandatory content completion for org 25232' },
};
