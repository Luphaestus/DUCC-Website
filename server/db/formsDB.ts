import { DatabaseWrapper } from './db.js';

export default class FormsDB {
    static async getVisibleForm(
        db: DatabaseWrapper,
        formId: number | string,
        userId: number
    ): Promise<any | undefined> {
        return db.get(`
            SELECT f.id, f.title, f.description, f.is_global, f.event_id,
                   f.expires_at, f.allow_multiple_responses
            FROM forms f
            WHERE f.id = ?
              AND (
                  f.is_global = 1 OR EXISTS (
                      SELECT 1 FROM event_attendees ea
                      WHERE ea.event_id = f.event_id AND ea.user_id = ?
                  )
              )
              AND (
                  NOT EXISTS (SELECT 1 FROM form_visibility_tags vt WHERE vt.form_id = f.id)
                  OR EXISTS (
                      SELECT 1 FROM form_visibility_tags vt
                      JOIN tag_whitelists tw ON tw.tag_id = vt.tag_id
                      WHERE vt.form_id = f.id AND tw.user_id = ?
                  )
              )
              AND (
                  NOT EXISTS (SELECT 1 FROM form_visibility_roles vr WHERE vr.form_id = f.id)
                  OR EXISTS (
                      SELECT 1 FROM form_visibility_roles vr
                      JOIN user_roles ur ON ur.role_id = vr.role_id
                      WHERE vr.form_id = f.id AND ur.user_id = ?
                  )
              )
              AND (
                  NOT EXISTS (SELECT 1 FROM form_visibility_permissions vp WHERE vp.form_id = f.id)
                  OR EXISTS (
                      SELECT 1 FROM form_visibility_permissions vp
                      WHERE vp.form_id = f.id AND (
                          EXISTS (
                              SELECT 1 FROM user_permissions up
                              WHERE up.permission_id = vp.permission_id AND up.user_id = ?
                          )
                          OR EXISTS (
                              SELECT 1 FROM role_permissions rp
                              JOIN user_roles ur ON ur.role_id = rp.role_id
                              WHERE rp.permission_id = vp.permission_id AND ur.user_id = ?
                          )
                      )
                  )
              )
        `, [formId, userId, userId, userId, userId, userId]);
    }

    static async getQuestionIds(db: DatabaseWrapper, formId: number | string): Promise<Array<{ id: number }>> {
        return db.all('SELECT id FROM form_questions WHERE form_id = ?', [formId]);
    }
}
