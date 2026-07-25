CREATE OR REPLACE FUNCTION fn_lubcron_notify_change()
      RETURNS TRIGGER AS $$
      DECLARE
        payload TEXT;
      BEGIN
        payload := json_build_object(
          'table', TG_TABLE_NAME,
          'action', TG_OP,
          'id', COALESCE(NEW.id, OLD.id)
        )::text;
        
        PERFORM pg_notify('lubcron_updates', payload);
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;

      -- Create trigger on executions
      DROP TRIGGER IF EXISTS trg_executions_notify ON executions;
      CREATE TRIGGER trg_executions_notify
      AFTER INSERT OR UPDATE OR DELETE ON executions
      FOR EACH ROW EXECUTE PROCEDURE fn_lubcron_notify_change();

      -- Create trigger on task_actions
      DROP TRIGGER IF EXISTS trg_task_actions_notify ON task_actions;
      CREATE TRIGGER trg_task_actions_notify
      AFTER INSERT OR UPDATE OR DELETE ON task_actions
      FOR EACH ROW EXECUTE PROCEDURE fn_lubcron_notify_change();

      -- Create trigger on lubrication_points
      DROP TRIGGER IF EXISTS trg_lubrication_points_notify ON lubrication_points;
      CREATE TRIGGER trg_lubrication_points_notify
      AFTER INSERT OR UPDATE OR DELETE ON lubrication_points
      FOR EACH ROW EXECUTE PROCEDURE fn_lubcron_notify_change();

      -- Create trigger on equipments
      DROP TRIGGER IF EXISTS trg_equipments_notify ON equipments;
      CREATE TRIGGER trg_equipments_notify
      AFTER INSERT OR UPDATE OR DELETE ON equipments
      FOR EACH ROW EXECUTE PROCEDURE fn_lubcron_notify_change();

      -- Create trigger on lubricants
      DROP TRIGGER IF EXISTS trg_lubricants_notify ON lubricants;
      CREATE TRIGGER trg_lubricants_notify
      AFTER INSERT OR UPDATE OR DELETE ON lubricants
      FOR EACH ROW EXECUTE PROCEDURE fn_lubcron_notify_change();

      -- Create trigger on sustainability_logs
      DROP TRIGGER IF EXISTS trg_sustainability_logs_notify ON sustainability_logs;
      CREATE TRIGGER trg_sustainability_logs_notify
      AFTER INSERT OR UPDATE OR DELETE ON sustainability_logs
      FOR EACH ROW EXECUTE PROCEDURE fn_lubcron_notify_change();